package main

import (
	"bytes"
	"encoding/json"
	"math"
	"net/url"

	"gorm.io/gorm/clause"
)

// Preserve omitted fields separately from explicit nulls for partial updates.
func (s *storage) parse(rid string) []M {
	var data any
	switch s.content {
	case "application/newlines":
		rows := []any{}
		for line := range bytes.SplitSeq(bytes.TrimSpace(s.raw), []byte("\n")) {
			if len(line) == 0 {
				continue
			}
			var row any
			check(json.Unmarshal(line, &row) == nil, 400, 6)
			rows = append(rows, row)
		}
		data = rows
	case "application/json", "text/plain":
		check(json.Unmarshal(s.raw, &data) == nil, 400, 6)
	default:
		check(false, 415)
	}
	if rid != "" {
		row, ok := data.(map[string]any)
		check(ok && (row["id"] == nil || row["id"] == "" || row["id"] == rid))
		row["id"] = rid
		data = []any{row}
	}
	rows, ok := data.([]any)
	check(ok && len(rows) <= 100, 400, 17)
	seen := map[string]bool{}
	size := 0
	writes := make([]M, 0, len(rows))
	for _, raw := range rows {
		row, _ := raw.(map[string]any)
		id := M(row).str("id")
		check(recordID.MatchString(id) && !seen[id], 400, 8)
		seen[id] = true
		w := M{"id": id}
		for _, k := range []string{"payload", "sortindex", "ttl"} {
			v, ok := row[k]
			if !ok {
				continue
			}
			w[k] = v
			if v == nil {
				continue
			}
			if k == "payload" {
				value, ok := v.(string)
				check(ok, 400, 8)
				size += len(value)
				check(size <= postLimit, 400, 17)
			} else {
				n, ok := v.(float64)
				check(ok && n == math.Trunc(n) && math.Abs(n) <= 999999999 && (k != "ttl" || n >= 0), 400, 8)
			}
		}
		writes = append(writes, w)
	}
	return writes
}

func upsert(db DB, table string, keys, fields []string, rows any) {
	var columns []clause.Column
	for _, key := range keys {
		columns = append(columns, clause.Column{Name: key})
	}
	done(db.Table(table).Clauses(clause.OnConflict{Columns: columns, DoUpdates: clause.AssignmentColumns(fields)}).Create(rows))
}

func (s *storage) write(q url.Values, rid string) any {
	writes := s.parse(rid)
	ids := make([]string, len(writes))
	for i, w := range writes {
		ids[i] = w.str("id")
	}
	result := M{"success": ids, "failed": M{}}
	batch := q.Get("batch")
	check(!q.Has("commit") || batch != "" && q.Get("commit") == "true")
	if q.Has("batch") {
		check(rid == "" && (batch == "true" || hex32.MatchString(batch)))
		id := batch
		if batch == "true" {
			id = random(16)
		}
		hash := digest(id)
		if batch != "true" {
			var saved struct {
				Items     string
				ObjectKey *string
			}
			check(one(s.tx.Table("sync_batches").Where("hash=? AND owner=? AND bucket=? AND expires>?", hash, s.owner, s.bucket, now()), &saved), 400, 15)
			var prev []M
			must(json.Unmarshal([]byte(s.read(saved.ObjectKey, saved.Items)), &prev))
			writes = append(prev, writes...)
		}
		size := 0
		for _, w := range writes {
			size += len(w.str("payload"))
		}
		check(len(writes) <= 1000 && size <= batchLimit, 400, 17)
		if !q.Has("commit") {
			data, e := json.Marshal(writes)
			must(e)
			key, inline := s.save(s.tx, string(data))
			upsert(s.tx, "sync_batches", []string{"hash"}, []string{"items", "object_key", "expires"}, map[string]any{"hash": hash, "owner": s.owner, "bucket": s.bucket, "expires": now() + 7200000, "items": inline, "object_key": key})
			s.status = 202
			result["batch"] = id
			return result
		}
		done(s.tx.Exec("DELETE FROM sync_batches WHERE hash=? AND owner=? AND bucket=?", hash, s.owner, s.bucket))
		unique := []M{}
		index := map[string]int{}
		for _, w := range writes {
			k := w.str("id")
			if i, ok := index[k]; ok {
				unique[i] = w
			} else {
				index[k] = len(unique)
				unique = append(unique, w)
			}
		}
		writes = unique
	}
	s.apply(writes)
	s.finish()
	if rid != "" {
		return seconds(s.stamp)
	}
	result["modified"] = seconds(s.stamp)
	return result
}

func (s *storage) apply(writes []M) {
	upsert(s.tx, "sync_collections", []string{"owner", "bucket"}, []string{"modified"}, map[string]any{"owner": s.owner, "bucket": s.bucket, "modified": s.stamp})
	for len(writes) > 0 {
		n := min(len(writes), 100)
		part := writes[:n]
		writes = writes[n:]
		ids := make([]string, n)
		for i, w := range part {
			ids[i] = w.str("id")
		}
		var rows []record
		done(s.tx.Table("sync_records").Where("owner=? AND bucket=? AND rid IN ? AND expires>?", s.owner, s.bucket, ids, now()).Find(&rows))
		old := map[string]record{}
		for _, r := range rows {
			old[r.Rid] = r
		}
		changes := make([]record, n)
		for i, w := range part {
			r, found := old[ids[i]]
			r.Owner = s.owner
			r.Bucket = s.bucket
			r.Rid = ids[i]
			r.Modified = s.stamp
			if _, ok := w["payload"]; ok || !found {
				r.ObjectKey, r.Payload = s.save(s.tx, w.str("payload"))
			}
			if value, ok := w["sortindex"]; ok {
				r.Sortindex = nil
				if value != nil {
					v := int64(value.(float64))
					r.Sortindex = &v
				}
			}
			if ttl, ok := w["ttl"]; ok || !found {
				r.Expires = 9007199254740991
				if ttl != nil {
					r.Expires = now() + int64(ttl.(float64))*1000
				}
			}
			changes[i] = r
		}
		upsert(s.tx, "sync_records", []string{"owner", "bucket", "rid"}, []string{"payload", "sortindex", "modified", "expires", "object_key"}, &changes)
	}
}
