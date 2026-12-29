package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const (
	requestLimit = 2600000
	postLimit    = 2097152
	batchLimit   = 8388608
)

var (
	syncPath       = regexp.MustCompile(`^/1\.5/(\d{1,12})(/.*)?$`)
	collectionPath = regexp.MustCompile(`^/storage/([a-zA-Z0-9_-]{1,32})(?:/([^/]+))?$`)
	recordID       = regexp.MustCompile(`^[\x21-\x7e]{1,64}$`)
	decimal        = regexp.MustCompile(`^\d+(\.\d+)?$`)
)

type syncOwner struct {
	Owner, Modified int64
	Kid             string
}

type record struct {
	Owner, Modified, Expires int64
	Bucket, Rid, Payload     string
	Sortindex                *int64
	ObjectKey                *string
}

type storage struct {
	*request
	uploads
	tx           DB
	owner, stamp int64
	bucket       string
}

func (c *request) exchangeToken() M {
	check(c.r.Method == "GET", 405)
	token := c.bearer()
	check(token != "", 401)
	a := verify(c.db, token)
	check(a.has(syncScope), 401)
	kid := c.r.Header.Get("X-KeyID")
	check(len(kid) == 36 && strings.HasPrefix(kid, strconv.FormatInt(a.Generation, 10)+"-"), 401)
	state, e := base64.RawURLEncoding.Strict().DecodeString(kid[14:])
	check(e == nil && len(state) == 16, 401)
	expected := c.r.Header.Get("X-Client-State")
	check(expected == "" || expected == hex.EncodeToString(state), 401)
	var user syncOwner
	id := random(32)
	keyBytes := make([]byte, 32)
	rand.Read(keyBytes)
	key := base64.RawURLEncoding.EncodeToString(keyBytes)
	var duration int64
	transaction(c.db, func(tx DB) {
		var u account
		done(lock(tx).Table("users").Where("uid=?", a.UID).Take(&u))
		if !one(tx.Table("sync_owners").Where("uid=?", a.UID), &user) {
			insert(tx, "sync_owners", M{"uid": a.UID, "kid": kid, "modified": 0})
			done(tx.Table("sync_owners").Where("uid=?", a.UID).Take(&user))
		}
		require(user.Kid == kid, 401, 110, "invalid-client-state")
		duration = min(3600, (a.Expires-now())/1000)
		check(duration > 0, 401)
		insert(tx, "sync_grants", M{"hash": digest(id), "secret": key, "token_hash": digest(token), "expires": a.Expires})
	})
	return M{"id": id, "key": key, "uid": user.Owner, "duration": duration, "hashalg": "sha256", "hashed_fxa_uid": digest("sync:" + a.UID)[:32], "api_endpoint": fmt.Sprintf("%s/1.5/%d", c.root, user.Owner)}
}

func seconds(n int64) float64 { return float64(n) / 100 }

func (c *request) syncRequest() any {
	c.h.Set("X-Timestamp", strconv.FormatInt(now()/1000, 10))
	c.h.Set("X-Weave-Timestamp", fmt.Sprintf("%.2f", seconds(now()/10)))
	if c.exchange {
		return c.exchangeToken()
	}
	match := syncPath.FindStringSubmatch(c.path)
	check(match != nil, 404)
	c.readBody(requestLimit)
	s := c.authenticate(true)
	touch(c.db, s)
	owner, _ := strconv.ParseInt(match[1], 10, 64)
	st := storage{request: c, owner: owner, uploads: uploads{store: c.store}}
	defer func() {
		if v := recover(); v != nil {
			st.rollback(c.db)
			panic(v)
		}
	}()
	var out any
	transaction(c.db, func(tx DB) {
		var user syncOwner
		check(one(lock(tx).Table("sync_owners").Where("uid=? AND owner=?", s.UID, owner), &user), 401)
		st.tx = tx
		st.stamp = max(now()/10, user.Modified+1)
		out = st.handle(match[2], user.Modified)
	})
	return out
}

func (s *storage) headers(n int64) {
	s.h.Set("X-Last-Modified", fmt.Sprintf("%.2f", seconds(n)))
	s.h.Set("X-Weave-Timestamp", fmt.Sprintf("%.2f", seconds(max(n, now()/10))))
}

func number(v string) float64 {
	check(decimal.MatchString(v))
	n, e := strconv.ParseFloat(v, 64)
	check(e == nil)
	return n
}

func (s *storage) condition(modified int64) {
	before, after := s.r.Header.Values("X-If-Unmodified-Since"), s.r.Header.Values("X-If-Modified-Since")
	check(len(before)+len(after) <= 1)
	if len(before) > 0 {
		check(seconds(modified) <= number(before[0]), 412)
	}
	if len(after) > 0 {
		check(seconds(modified) > number(after[0]), 304)
	}
}

func (s *storage) finish() {
	done(s.tx.Exec("UPDATE sync_owners SET modified=? WHERE owner=?", s.stamp, s.owner))
	s.headers(s.stamp)
}

func (s *storage) handle(path string, modified int64) any {
	method := s.r.Method
	s.headers(modified)
	if method == "GET" && strings.HasPrefix(path, "/info/") {
		s.condition(modified)
		return s.info(path[6:])
	}
	if method == "DELETE" && slices.Contains([]string{"", "/", "/storage", "/storage/"}, path) {
		s.condition(modified)
		done(s.tx.Exec("DELETE FROM sync_collections WHERE owner=?", s.owner))
		done(s.tx.Exec("DELETE FROM sync_batches WHERE owner=?", s.owner))
		s.finish()
		return seconds(s.stamp)
	}
	match := collectionPath.FindStringSubmatch(path)
	check(match != nil, 404)
	s.bucket = match[1]
	rid, e := url.PathUnescape(match[2])
	check(e == nil && (rid == "" || recordID.MatchString(rid)))
	q := s.r.URL.Query()
	var ids []string
	if q.Has("ids") {
		ids = strings.Split(q.Get("ids"), ",")
		check(rid == "" && len(ids) <= 100)
		for _, id := range ids {
			check(recordID.MatchString(id))
		}
	}
	const where = "owner=? AND bucket=?"
	var previous int64
	var item record
	if rid != "" {
		one(s.tx.Table("sync_records").Where(where+" AND rid=? AND expires>?", s.owner, s.bucket, rid, now()), &item)
		previous = item.Modified
	} else {
		done(s.tx.Table("sync_collections").Where(where, s.owner, s.bucket).Select("modified").Scan(&previous))
	}
	s.headers(previous)
	s.condition(previous)
	switch method {
	case "GET":
		if rid == "" {
			return s.list(q, ids)
		}
		check(item.Rid != "", 404)
		return s.encode(item)
	case "DELETE":
		if rid != "" {
			ids = []string{rid}
		}
		if ids != nil {
			done(s.tx.Exec("DELETE FROM sync_records WHERE "+where+" AND rid IN ?", s.owner, s.bucket, ids))
			done(s.tx.Exec("UPDATE sync_collections SET modified=? WHERE "+where, s.stamp, s.owner, s.bucket))
		} else {
			done(s.tx.Exec("DELETE FROM sync_collections WHERE "+where, s.owner, s.bucket))
			done(s.tx.Exec("DELETE FROM sync_batches WHERE "+where, s.owner, s.bucket))
		}
		s.finish()
		return seconds(s.stamp)
	default:
		check(method == "PUT" && rid != "" || method == "POST" && rid == "", 405)
		return s.write(q, rid)
	}
}

func (s *storage) encode(r record) M {
	m := M{"id": r.Rid, "payload": s.read(r.ObjectKey, r.Payload), "modified": seconds(r.Modified)}
	if r.Sortindex != nil {
		m["sortindex"] = *r.Sortindex
	}
	return m
}

func (s *storage) list(q url.Values, ids []string) []any {
	db := s.tx.Table("sync_records").Where("owner=? AND bucket=? AND expires>?", s.owner, s.bucket, now())
	if ids != nil {
		db = db.Where("rid IN ?", ids)
	}
	if q.Has("newer") {
		db = db.Where("modified>?", int64(math.Floor(number(q.Get("newer"))*100+.0001)))
	}
	if q.Has("older") {
		db = db.Where("modified<?", int64(math.Ceil(number(q.Get("older"))*100-.0001)))
	}
	switch q.Get("sort") {
	case "index":
		db = db.Order("coalesce(sortindex,0) DESC")
	case "oldest":
		db = db.Order("modified ASC")
	default:
		db = db.Order("modified DESC")
	}
	limit, offset := 1000, 0
	if q.Has("limit") {
		n, e := strconv.Atoi(q.Get("limit"))
		check(e == nil && n > 0)
		limit = min(n, 1000)
	}
	if q.Has("offset") {
		n, e := strconv.Atoi(q.Get("offset"))
		check(e == nil && n >= 0 && n <= 9007199254740991)
		offset = n
	}
	var rows []record
	if !q.Has("full") {
		db = db.Select("rid")
	}
	done(db.Order("rid ASC").Limit(limit + 1).Offset(offset).Find(&rows))
	if len(rows) > limit {
		rows = rows[:limit]
		s.h.Set("X-Weave-Next-Offset", strconv.Itoa(offset+limit))
	}
	s.h.Set("X-Weave-Records", strconv.Itoa(len(rows)))
	if q.Has("full") {
		s.loadObjects(rows)
	}
	out := make([]any, len(rows))
	for i, r := range rows {
		if q.Has("full") {
			out[i] = s.encode(r)
		} else {
			out[i] = r.Rid
		}
	}
	return out
}

type totals struct {
	Bucket               string
	Total, Bytes, Latest int64
}

func usage(db DB, owner int64) []totals {
	size := "octet_length(payload)"
	if db.Name() == "sqlite" {
		size = "length(cast(payload AS blob))"
	}
	var rows []totals
	done(db.Raw(`SELECT bucket,count(*) AS total,max(r.modified) AS latest,sum(coalesce(o.bytes,`+size+`)) AS bytes FROM sync_records r
 LEFT JOIN sync_objects o ON r.object_key=o.object_key WHERE owner=? AND expires>? GROUP BY bucket`, owner, now()).Scan(&rows))
	return rows
}

func (s *storage) info(key string) any {
	out := M{}
	switch key {
	case "configuration":
		return M{"max_request_bytes": requestLimit, "max_record_payload_bytes": postLimit, "max_post_records": 100, "max_post_bytes": postLimit, "max_total_records": 1000, "max_total_bytes": batchLimit}
	case "collections":
		var rows []struct {
			Bucket   string
			Modified int64
		}
		done(s.tx.Table("sync_collections").Where("owner=?", s.owner).Find(&rows))
		for _, r := range rows {
			out[r.Bucket] = seconds(r.Modified)
		}
	case "quota", "collection_usage", "collection_counts":
		var total int64
		for _, r := range usage(s.tx, s.owner) {
			total += r.Bytes
			if key == "collection_counts" {
				out[r.Bucket] = r.Total
			} else {
				out[r.Bucket] = float64(r.Bytes) / 1024
			}
		}
		if key == "quota" {
			return []any{float64(total) / 1024, nil}
		}
	default:
		check(false, 404)
	}
	return out
}
