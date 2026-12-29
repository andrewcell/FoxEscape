package main

import (
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf16"

	"go.mozilla.org/hawk"
	"golang.org/x/crypto/scrypt"
)

const (
	day = 86400000
	// Anyone who can reach the server can ask for an account. Bound the queue.
	maxRequests = 200
	requestLife = 14 * day
)

var (
	hex64       = regexp.MustCompile("^[a-f0-9]{64}$")
	hex32       = regexp.MustCompile("^[a-f0-9]{32}$")
	address     = regexp.MustCompile(`^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]{2,}$`)
	invalidName = regexp.MustCompile("[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]")
)

type account struct {
	UID, Email, Salt, Verifier string
	Generation                 int64
}

// A signup waiting for the administrator. It has no user ID and cannot sign in.
type signupRequest struct {
	ID, Email, Salt, Verifier string
	Created, Expires          int64
}

type session struct {
	SID                                                 string `gorm:"column:sid"`
	UID, Hawk, Device, Name, Type, Label, Email, Secret string
	Expires, Seen                                       int64
}

func random(n int) string { b := make([]byte, n); rand.Read(b); return hex.EncodeToString(b) }

func digest(v string) string { sum := sha256.Sum256([]byte(v)); return hex.EncodeToString(sum[:]) }

func normalize(v string) string {
	check(len(v) <= 254)
	email := strings.ToLower(strings.TrimSpace(v))
	check(address.MatchString(email))
	return email
}

func label(v string) string {
	name := strings.TrimSpace(v)
	require(name != "" && len(utf16.Encode([]rune(name))) <= 80 && !invalidName.MatchString(v), 400, 107, "Invalid device name")
	return name
}

func credentials(secret string) (string, string) {
	token, e := hex.DecodeString(secret)
	must(e)
	b, e := hkdf.Key(sha256.New, token, nil, "identity.mozilla.com/picl/v1/sessionToken", 64)
	must(e)
	return digest(hex.EncodeToString(b[:32])), hex.EncodeToString(b[32:])
}

func firstAccount(db DB) bool {
	return exists(db.Table("server_admin").Where("id = 1 AND uid IS NULL")) && !exists(db.Table("users"))
}

func isAdmin(db DB, uid string) bool {
	return exists(db.Table("server_admin").Where("id = 1 AND uid = ?", uid))
}

// Serialize code rotation and both registration paths on the same slot.
func lockSetup(tx DB) bool {
	done(tx.Exec("UPDATE server_admin SET id=1 WHERE id=1"))
	return firstAccount(tx)
}

func setupCode(db DB) string {
	code := random(20)
	transaction(db, func(tx DB) {
		require(lockSetup(tx), 409, 101, "Setup already completed")
		done(tx.Exec("DELETE FROM setup_codes WHERE id=1"))
		insert(tx, "setup_codes", M{"id": 1, "hash": digest(code), "expires": now() + 15*60000})
	})
	return code
}

// Existing verifiers use the UTF-8 text of both hex strings.
func verifier(pw, salt string) string {
	v, e := scrypt.Key([]byte(pw), []byte(salt), 32768, 8, 3, 32)
	must(e)
	return hex.EncodeToString(v)
}

func newAccount(email string) account {
	return account{UID: random(16), Email: email, Salt: random(16), Generation: now()}
}

// Callers hold the setup lock, so two requests for one address cannot race.
// Never replace a waiting request, or a stranger could swap in their password.
// The response is the same whether or not the address is already in use.
func requestAccount(tx DB, u account) {
	t := now()
	done(tx.Exec("DELETE FROM signup_requests WHERE expires<=?", t))
	var waiting int64
	done(tx.Table("signup_requests").Count(&waiting))
	require(waiting < maxRequests, 429, 114, "Try again later")
	if exists(tx.Table("users").Where("email=?", u.Email)) || exists(tx.Table("signup_requests").Where("email=?", u.Email)) {
		return
	}
	insert(tx, "signup_requests", M{"id": random(16), "email": u.Email, "salt": u.Salt, "verifier": u.Verifier, "created": t, "expires": t + requestLife})
}

func createAccount(tx DB, u account) {
	lockSetup(tx)
	require(!exists(tx.Table("users").Where("email=?", u.Email)), 409, 101, "Already registered")
	done(tx.Exec("DELETE FROM signup_requests WHERE email=?", u.Email))
	done(tx.Table("users").Create(&u))
}

// The dashboard approves by ID so a replaced request is never approved by mistake.
func approve(db DB, column, value string) {
	transaction(db, func(tx DB) {
		require(!lockSetup(tx), 409, 101, "Create the administrator first")
		var r signupRequest
		require(one(tx.Table("signup_requests").Where(column+"=? AND expires>?", value, now()), &r), 404, 116, "No pending signup request")
		u := newAccount(r.Email)
		u.Salt, u.Verifier = r.Salt, r.Verifier
		createAccount(tx, u)
	})
}

// The administrator's browser derives authPW. The server never receives the password.
func (c *request) addAccount() M {
	email := normalize(c.body.str("email"))
	defer c.limit(email)()
	pw := c.body.str("authPW")
	check(hex64.MatchString(pw))
	u := newAccount(email)
	u.Verifier = verifier(pw, u.Salt)
	transaction(c.db, func(tx DB) { createAccount(tx, u) })
	return M{}
}

func (s *server) limit(email string) func() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if t := now() / 60000; t != s.minute {
		s.minute = t
		s.attempts = make(map[string]int)
	}
	require(s.active < 4 && s.attempts[email] < 10 && len(s.attempts) < 2000, 429, 114, "Try again later")
	s.active++
	s.attempts[email]++
	return func() { s.mu.Lock(); s.active--; s.mu.Unlock() }
}

func (c *request) login(role string) M {
	b := c.body
	email := normalize(b.str("email"))
	defer c.limit(email)()
	pw := b.str("authPW")
	check(hex64.MatchString(pw))
	signup := c.path == "/api/signup" || c.path == "/api/admin/setup"
	var u account
	found := one(c.db.Table("users").Where("email = ?", email), &u)
	var waiting signupRequest
	if !found {
		u = newAccount(email)
		if !signup && one(c.db.Table("signup_requests").Where("email=? AND expires>?", email, now()), &waiting) {
			u.Salt = waiting.Salt
		}
	}
	proof := verifier(pw, u.Salt)
	matches := func(saved string) bool { return subtle.ConstantTimeCompare([]byte(proof), []byte(saved)) == 1 }
	secret := random(32)
	pending := false
	transaction(c.db, func(tx DB) {
		if signup {
			first := lockSetup(tx)
			require(role != "admin" || first, 409, 101, "Setup already completed")
			if !first {
				u.Verifier = proof
				requestAccount(tx, u)
				pending = true
				return
			}
			code := b.str("setupCode")
			require(len(code) == 40 && done(tx.Exec("DELETE FROM setup_codes WHERE id=1 AND hash=? AND expires>?", digest(code), now())) == 1, 403, 110, "Invalid or expired setup code")
			u.Verifier = proof
			createAccount(tx, u)
			require(done(tx.Exec("UPDATE server_admin SET uid=? WHERE id=1 AND uid IS NULL", u.UID)) == 1, 409, 101, "Setup already completed")
		} else {
			// Only someone who knows the requested password learns that it is waiting.
			require(found || waiting.ID == "" || !matches(waiting.Verifier), 403, 110, "Awaiting approval")
			require(found && matches(u.Verifier), 401, 103, "Invalid credentials")
		}
		if role != "" {
			require(role != "admin" || isAdmin(tx, u.UID), 403, 110, "Administrator required")
			values := M{"uid": u.UID, "hash": digest(secret), "expires": now() + 3600000}
			// A second password verification can share the account sign-in's lifetime.
			if c.path == "/api/admin/login" && b["linkAccount"] == true {
				hash, expires := c.linkedAccount(tx, u.UID)
				values["account_hash"] = hash
				values["expires"] = expires
			}
			insert(tx, role+"_sessions", values)
		} else {
			sid, key := credentials(secret)
			values := M{"sid": sid, "uid": u.UID, "hawk": key, "expires": now() + 90*day}
			if _, ok := b["deviceName"]; ok {
				values["label"] = label(b.str("deviceName"))
			}
			insert(tx, "sessions", values)
		}
	})
	if pending {
		c.status = 202
		return M{"pending": true}
	}
	if role != "" {
		c.cookie(role, secret)
		return M{}
	}
	return M{"uid": u.UID, "email": u.Email, "generation": u.Generation, "sessionToken": secret, "verified": true}
}

func (c *request) authenticate(storage bool) session {
	msg := "Invalid session"
	if storage {
		msg = "Invalid storage credentials"
	}
	valid := func(ok bool) { require(ok, 401, 110, msg) }
	id, bearer := strings.CutPrefix(c.auth, "Bearer fxs_")
	var a *hawk.Auth
	if storage || !bearer {
		valid(strings.HasPrefix(c.auth, "Hawk "))
		var e error
		a, e = hawk.ParseRequestHeader(c.auth)
		valid(e == nil)
		id = a.Credentials.ID
	}
	valid(hex64.MatchString(id))
	var s session
	t := now()
	if storage {
		valid(done(c.db.Raw(`SELECT s.*,g.secret FROM sync_grants g JOIN tokens t ON g.token_hash=t.hash
 JOIN sessions s ON t.sid=s.sid WHERE g.hash=? AND g.expires>? AND t.expires>? AND s.expires>?`, digest(id), t, t, t).Scan(&s)) == 1)
	} else {
		valid(done(c.db.Raw("SELECT s.*,u.email FROM sessions s JOIN users u ON u.uid=s.uid WHERE s.sid=? AND s.expires>?", digest(id), t).Scan(&s)) == 1)
		if bearer {
			return s
		}
	}
	a.Method = c.r.Method
	a.RequestURI = c.r.URL.RequestURI()
	a.Host = c.host
	a.Port = c.port
	a.Credentials.Hash = sha256.New
	scope := s.SID
	if storage {
		a.Credentials.Key = s.Secret
		scope = "storage:" + s.UID
	} else {
		key, e := hex.DecodeString(s.Hawk)
		valid(e == nil)
		a.Credentials.Key = string(key)
	}
	valid(a.Valid() == nil)
	if len(a.Hash) > 0 || !storage && len(c.raw) > 0 {
		h := a.PayloadHash(strings.ToLower(strings.TrimSpace(c.content)))
		h.Write(c.raw)
		valid(a.ValidHash(h))
	}
	nonce := digest(scope + ":" + strconv.FormatInt(a.Timestamp.Unix(), 10) + ":" + a.Nonce)
	valid(c.db.Exec("INSERT INTO nonces (hash,expires) VALUES (?,?)", nonce, t+125000).Error == nil)
	return s
}
