package main

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/minio/minio-go/v7/pkg/signer"
)

type objectStore struct {
	location, dir, base, region, access, secret string
	client                                      *http.Client
}

func newStore() objectStore {
	var o objectStore
	switch env("SYNC_STORAGE", "db") {
	case "db":
		return o
	case "filesystem":
		dir, e := filepath.Abs(env("SYNC_STORAGE_PATH", "data/objects"))
		must(e)
		must(os.MkdirAll(dir, 0700))
		o.dir = dir
		o.location = digest(dir)
	case "s3":
		bucket := os.Getenv("S3_BUCKET")
		o.access = os.Getenv("S3_ACCESS_KEY_ID")
		o.secret = os.Getenv("S3_SECRET_ACCESS_KEY")
		o.region = env("S3_REGION", "us-east-1")
		if !regexp.MustCompile(`^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`).MatchString(bucket) || o.access == "" || o.secret == "" {
			panic("Missing or invalid S3 configuration")
		}
		o.base = endpoint(os.Getenv("S3_ENDPOINT"), true) + "/" + bucket + "/"
		o.location = digest(o.base)
		o.client = &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	default:
		panic("SYNC_STORAGE must be db, filesystem or s3")
	}
	return o
}

func (o objectStore) object(method, key, value string) string {
	if !hex64.MatchString(key) || o.location == "" {
		panic("Invalid object key or storage")
	}
	name := "foxescape/" + key[:2] + "/" + key
	if o.dir != "" {
		path := filepath.Join(o.dir, name)
		switch method {
		case "PUT":
			must(os.MkdirAll(filepath.Dir(path), 0700))
			f, e := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
			must(e)
			_, e = f.WriteString(value)
			if e == nil {
				e = f.Sync()
			}
			closeErr := f.Close()
			must(e)
			must(closeErr)
		case "GET":
			data, e := os.ReadFile(path)
			must(e)
			return string(data)
		case "DELETE":
			if e := os.Remove(path); !os.IsNotExist(e) {
				must(e)
			}
		}
		return ""
	}
	req, e := http.NewRequest(method, o.base+name, strings.NewReader(value))
	must(e)
	if method == "PUT" {
		req.Header.Set("Content-Type", "application/octet-stream")
	}
	req.Header.Set("X-Amz-Content-Sha256", digest(value))
	res, e := o.client.Do(signer.SignV4(*req, o.access, o.secret, "", o.region))
	must(e)
	defer res.Body.Close()
	if method == "DELETE" && res.StatusCode == 404 {
		return ""
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		panic("S3 request failed")
	}
	if method == "GET" {
		data, e := io.ReadAll(res.Body)
		must(e)
		return string(data)
	}
	return ""
}

type uploads struct {
	store   objectStore
	pending []string
}

func (u *uploads) save(db DB, value string) (*string, string) {
	if u.store.location == "" {
		return nil, value
	}
	key := random(32)
	insert(db, "sync_objects", M{"object_key": key, "bytes": len(value), "location": u.store.location})
	u.pending = append(u.pending, key)
	u.store.object("PUT", key, value)
	return &key, ""
}

func (u *uploads) read(key *string, value string) string {
	if key == nil {
		return value
	}
	return u.store.object("GET", *key, "")
}

// Interrupted commits can succeed. Delete only immutable keys absent from SQL.
func (u *uploads) rollback(db DB) {
	for _, key := range u.pending {
		if !exists(db.Table("sync_objects").Where("object_key=?", key)) {
			u.store.object("DELETE", key, "")
		}
	}
}

func (o objectStore) collect(db DB) {
	if o.location == "" {
		return
	}
	var keys []string
	done(db.Raw(`SELECT o.object_key FROM sync_objects o WHERE o.location=?
 AND NOT EXISTS (SELECT 1 FROM sync_records r WHERE r.object_key=o.object_key)
 AND NOT EXISTS (SELECT 1 FROM sync_batches b WHERE b.object_key=o.object_key) LIMIT 500`, o.location).Scan(&keys))
	for _, key := range keys {
		o.object("DELETE", key, "")
		done(db.Exec("DELETE FROM sync_objects WHERE object_key=?", key))
	}
}

func (o objectStore) validate(db DB) {
	if exists(db.Table("sync_objects").Where("location <> ?", o.location)) {
		panic("Existing Sync objects require the original storage configuration")
	}
}

// Load at most eight external payloads at a time, without sharing a DB handle
// between goroutines. Report failed reads to the transaction's goroutine.
func (u *uploads) loadObjects(rows []record) {
	if u.store.location == "" {
		return
	}
	for len(rows) > 0 {
		n := min(8, len(rows))
		var wg sync.WaitGroup
		var once sync.Once
		var failure any
		for i := range n {
			r := &rows[i]
			if r.ObjectKey == nil {
				continue
			}
			wg.Go(func() {
				defer func() {
					if v := recover(); v != nil {
						once.Do(func() { failure = v })
					}
				}()
				r.Payload = u.read(r.ObjectKey, "")
				r.ObjectKey = nil
			})
		}
		wg.Wait()
		if failure != nil {
			panic(failure)
		}
		rows = rows[n:]
	}
}
