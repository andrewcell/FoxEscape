package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func rejects(t *testing.T, expected string, run func()) {
	t.Helper()
	defer func() {
		v, _ := recover().(string)
		if !strings.Contains(v, expected) {
			t.Fatalf("expected rejection containing %q, got %q", expected, v)
		}
	}()
	run()
}

func TestEndpoint(t *testing.T) {
	for _, u := range []string{"http://example.com", "https://example.com/path", "https://user@example.com", "https://example.com/?key=x"} {
		rejects(t, "Invalid service URL", func() { endpoint(u, false) })
	}
	rejects(t, "Invalid service URL", func() { endpoint("https://sync.example.com/1.0/sync/1.5", true) })
	if endpoint("https://sync.example.com/token/", true) != "https://sync.example.com/token" {
		t.Fatal("base path changed")
	}
}

func closeDB(db DB) { pool, e := db.DB(); must(e); must(pool.Close()) }

func TestAdminUpgrade(t *testing.T) {
	db := openDB("sqlite::memory:")
	defer closeDB(db)
	done(db.Exec("DELETE FROM server_admin"))
	for _, id := range []int{200, 100} {
		done(db.Exec("INSERT INTO users (uid,email,generation,salt,verifier) VALUES (?,?,?,?,?)", id, id, id, random(16), random(32)))
	}
	for range 2 {
		done(db.Exec("DELETE FROM foxescape_migrations WHERE name='Admin1798416000002'"))
		transaction(db, migrate)
		if !isAdmin(db, "100") {
			t.Fatal("earliest account lost administrator slot")
		}
	}
	done(db.Exec("CREATE TABLE fxa_migrations(id INTEGER PRIMARY KEY)"))
	rejects(t, "Conflicting", func() { transaction(db, migrate) })
}

func TestExternalObjectsRestart(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("SYNC_STORAGE", "filesystem")
	t.Setenv("SYNC_STORAGE_PATH", dir)
	uri := "sqlite:" + filepath.Join(dir, "db.sqlite")
	db := openDB(uri)
	u := uploads{store: newStore()}
	var key *string
	transaction(db, func(tx DB) { key, _ = u.save(tx, "테스트") })
	closeDB(db)
	db = openDB(uri)
	defer closeDB(db)
	rejects(t, "original storage", func() { objectStore{}.validate(db) })
	next := uploads{store: newStore()}
	next.store.validate(db)
	if next.read(key, "") != "테스트" {
		t.Fatal("stored object changed")
	}
	next.store.collect(db)
	if _, e := os.Stat(filepath.Join(dir, "foxescape", (*key)[:2], *key)); !os.IsNotExist(e) {
		t.Fatal("orphan was not removed")
	}
}

func TestSetupCodeExpires(t *testing.T) {
	db := openDB("sqlite::memory:")
	defer closeDB(db)
	code := setupCode(db)
	if !exists(db.Table("setup_codes").Where("hash=?", digest(code))) {
		t.Fatal("setup code hash missing")
	}
	done(db.Exec("UPDATE setup_codes SET expires=0"))
	req := request{server: &server{db: db}, path: "/api/admin/setup", body: M{"email": "setup@example.invalid", "authPW": random(32), "setupCode": code}}
	defer func() {
		rejected, ok := recover().(failure)
		if !ok || rejected.status != 403 || !firstAccount(db) {
			t.Fatal("expired setup code should not claim ownership")
		}
	}()
	req.login("admin")
}

func TestRequestQueueIsBounded(t *testing.T) {
	db := openDB("sqlite::memory:")
	defer closeDB(db)
	add := func(i int) {
		transaction(db, func(tx DB) { requestAccount(tx, newAccount(fmt.Sprintf("user%d@example.invalid", i))) })
	}
	for i := range maxRequests {
		add(i)
	}
	func() {
		defer func() {
			if rejected, ok := recover().(failure); !ok || rejected.status != 429 {
				t.Fatal("full queue should reject new requests")
			}
		}()
		add(maxRequests)
	}()
	// Expired requests free their place.
	done(db.Exec("UPDATE signup_requests SET expires=0"))
	add(maxRequests)
	var n int64
	done(db.Table("signup_requests").Count(&n))
	if n != 1 {
		t.Fatal("expired requests were kept")
	}
}
