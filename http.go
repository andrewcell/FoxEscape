package main

import (
	"embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

//go:embed web/*.html web/panel.css web/logo.png assets/logos/03-open-globe.svg dist/*.js
var assets embed.FS

type M map[string]any

func (m M) str(k string) string { v, _ := m[k].(string); return v }

func now() int64 { return time.Now().UnixMilli() }

// A rejected request unwinds through GORM's transaction rollback before
// ServeHTTP writes any response. Never serialize internal errors.
type failure struct {
	status, errno int
	message       string
}

func require(ok bool, status, errno int, message string) {
	if !ok {
		panic(failure{status, errno, message})
	}
}

func check(ok bool, status ...int) {
	if ok {
		return
	}
	code, errno := 400, 107
	if len(status) > 0 {
		code = status[0]
	}
	if len(status) > 1 {
		errno = status[1]
	}
	panic(failure{code, errno, "Invalid request"})
}

func unsupported() any { panic(failure{404, 116, "Unsupported endpoint"}) }

type request struct {
	*server
	r                          *http.Request
	h                          http.Header
	path, route, content, auth string
	raw                        []byte
	body                       M
	status                     int
	storage, exchange          bool
}

func (c *request) readBody(limit int64) {
	data, e := io.ReadAll(io.LimitReader(c.r.Body, limit+1))
	check(e == nil)
	if c.storage {
		check(int64(len(data)) <= limit, 413)
	} else {
		check(int64(len(data)) <= limit, 413, 113)
	}
	c.raw = data
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
	h.Set("Content-Type", "application/json; charset=utf-8")
	path := r.URL.EscapedPath()
	c := &request{server: s, r: r, h: h, path: path, route: r.Method + " " + path, auth: r.Header.Get("Authorization"), status: 200}
	c.content, _, _ = strings.Cut(r.Header.Get("Content-Type"), ";")
	c.exchange = s.base == s.root && path == "/1.0/sync/1.5"
	c.storage = s.base == s.root && strings.HasPrefix(path, "/1.5/")
	defer func() {
		if v := recover(); v != nil {
			err, ok := v.(failure)
			if !ok {
				fmt.Fprintf(os.Stderr, "Request failed (%T)\n", v)
				err = failure{500, 999, "Internal error"}
			}
			var result any = M{"code": err.status, "errno": err.errno, "error": err.message, "message": err.message}
			if c.exchange {
				status := "invalid-credentials"
				if err.message == "invalid-client-state" {
					status = err.message
				}
				result = M{"status": status, "errors": []string{}}
			} else if c.storage {
				result = err.errno
				if err.errno == 107 || !ok {
					result = 0
				}
			}
			w.WriteHeader(err.status)
			if err.status != 304 {
				json.NewEncoder(w).Encode(result)
			}
		}
	}()
	if r.Method == "GET" && c.static(w) {
		return
	}
	var value any
	if c.storage || c.exchange {
		value = c.syncRequest()
	} else {
		value = c.accountRequest()
	}
	if list, ok := value.([]any); ok && c.storage && strings.HasPrefix(r.Header.Get("Accept"), "application/newlines") && strings.Contains(path, "/storage/") {
		h.Set("Content-Type", "application/newlines")
		enc := json.NewEncoder(w)
		for _, v := range list {
			if enc.Encode(v) != nil {
				return
			}
		}
		return
	}
	data, e := json.Marshal(value)
	must(e)
	w.WriteHeader(c.status)
	w.Write(data)
}

// Firefox opens the root URL for Sync as well as ordinary visits. These
// parameters select a page only. The client still needs a live WebChannel.
func (c *request) syncEntry() bool {
	q := c.r.URL.Query()
	for _, key := range []string{"service", "context", "client_id", "scope"} {
		if len(q[key]) > 1 {
			return false
		}
	}
	client, context := q.Get("client_id"), q.Get("context")
	if strings.HasPrefix(c.path, "/oauth") {
		return context == "oauth_webchannel_v1" && (mobile(client) && mobileScope(q.Get("scope")) ||
			client == desktop && q.Get("scope") == syncScope+" profile")
	}
	return q.Get("service") == "sync" && (context == "oauth_webchannel_v1" || context == "fx_desktop_v3") &&
		(!q.Has("client_id") || client == desktop)
}

func (c *request) static(w http.ResponseWriter) bool {
	file, kind := "", "text/html; charset=utf-8"
	switch c.path {
	case "/settings", "/settings/", "/settings/clients", "/settings/clients/", "/account", "/devices":
		file = "web/account.html"
	case "/connect_another_device", "/connect_another_device/":
		file = "web/connect.html"
	case "/admin", "/admin/":
		file = "web/admin.html"
	case "/", "/oauth", "/oauth/force_auth", "/oauth/signin", "/oauth/signup", "/signin", "/signup":
		file = "web/account.html"
		if c.syncEntry() {
			file = "web/index.html"
		}
	case "/connect":
		file = "web/index.html"
	case "/panel.css":
		file = "web/panel.css"
		kind = "text/css; charset=utf-8"
	case "/logo.svg", "/logo.png", "/favicon.ico":
		c.h.Set("Cache-Control", "public, max-age=3600")
		file = "web/logo.png"
		kind = "image/png"
		if c.path == "/logo.svg" {
			file = "assets/logos/03-open-globe.svg"
			kind = "image/svg+xml"
		}
	case "/client.js", "/admin.js", "/account.js", "/connect.js", "/theme.js":
		file = "dist" + c.path
		kind = "text/javascript; charset=utf-8"
	default:
		return false
	}
	data, e := assets.ReadFile(file)
	must(e)
	c.h.Set("Content-Type", kind)
	w.Write(data)
	return true
}

func (c *request) origin() { check(c.r.Header.Get("Origin") == c.root, 403) }

func (c *request) bearer() string {
	v, ok := strings.CutPrefix(c.auth, "Bearer ")
	if !ok || !hex64.MatchString(v) {
		return ""
	}
	return v
}

func (c *request) accountRequest() any {
	root := c.root
	switch c.route {
	case "GET /healthz":
		exists(c.db.Table("users"))
		return M{"ok": true}
	case "GET /.well-known/fxa-client-configuration":
		return M{"auth_server_base_url": root, "profile_server_base_url": root, "oauth_server_base_url": root, "sync_tokenserver_base_url": c.base, "pairing_server_base_uri": "ws" + root[4:] + "/pair"}
	case "GET /.well-known/openid-configuration":
		return M{"issuer": root, "authorization_endpoint": root + "/oauth", "token_endpoint": root + "/v1/oauth/token", "userinfo_endpoint": root + "/v1/profile", "jwks_uri": root + "/v1/jwks", "introspection_endpoint": root + "/v1/introspect"}
	case "GET /v1/jwks":
		return M{"keys": []string{}}
	}
	c.readBody(65536)
	b := M{}
	if len(c.raw) > 0 {
		check(c.r.Method == "POST" && c.content == "application/json", 415)
		check(json.Unmarshal(c.raw, &b) == nil && b != nil)
	}
	c.body = b
	role := ""
	if strings.HasPrefix(c.path, "/api/admin/") {
		role = "admin"
	} else if strings.HasPrefix(c.path, "/api/account/") {
		role = "account"
	}
	switch c.route {
	case "GET /api/setup":
		return M{"needsSetup": firstAccount(c.db)}
	case "POST /api/account/firefox":
		c.origin()
		s := c.authenticate(false)
		require(s.Device != "", 401, 110, "Registered device required")
		secret := random(32)
		insert(c.db, "account_sessions", M{"hash": digest(secret), "uid": s.UID, "sid": s.SID, "expires": min(s.Expires, now()+3600000)})
		c.cookie(role, secret)
		return M{"admin": isAdmin(c.db, s.UID)}
	case "POST /api/account/login", "POST /api/admin/setup", "POST /api/admin/login", "POST /api/signup", "POST /api/login":
		c.origin()
		return c.login(role)
	case "POST /v1/oauth/token":
		if mobile(b.str("client_id")) && c.auth == "" {
			return c.issue(session{})
		}
	case "POST /v1/introspect":
		return M{"active": mobileSession(c.db, b.str("token")).SID != ""}
	case "POST /v1/oauth/destroy", "POST /v1/destroy":
		if c.path == "/v1/oauth/destroy" {
			check(b.str("client_id") == desktop)
		} else if token, ok := b["refresh_token"].(string); ok {
			if s := mobileSession(c.db, token); s.SID != "" {
				done(c.db.Exec("DELETE FROM sessions WHERE sid = ?", s.SID))
			}
			return M{}
		}
		if token, ok := b["token"].(string); ok {
			done(c.db.Exec("DELETE FROM tokens WHERE hash = ?", digest(token)))
		}
		return M{}
	case "POST /v1/verify":
		t := verify(c.db, b.str("token"))
		return M{"user": t.UID, "client_id": t.ClientID, "generation": t.Generation, "scope": strings.Fields(t.Scope)}
	case "GET /v1/profile":
		t := verify(c.db, c.bearer())
		if t.has("profile") {
			return M{"uid": t.UID, "email": t.Email, "displayName": nil, "avatar": root + "/logo.png", "avatarDefault": true}
		}
		check(t.has("profile:uid"), 403)
		return M{"uid": t.UID}
	case "GET /v1/account/status":
		uid := c.r.URL.Query().Get("uid")
		check(hex32.MatchString(uid))
		return M{"exists": exists(c.db.Table("users").Where("uid = ?", uid))}
	}
	if role != "" {
		return c.manage(role)
	}
	var s session
	if token := c.bearer(); token != "" && strings.HasPrefix(c.path, "/v1/account/device") {
		s = mobileSession(c.db, token)
		check(s.SID != "", 401, 110)
	} else {
		s = c.authenticate(false)
	}
	if c.route != "POST /v1/account/device" {
		touch(c.db, s)
	}
	switch c.route {
	case "POST /v1/oauth/authorization":
		return c.authorize(s)
	case "POST /v1/oauth/token":
		return c.issue(s)
	case "GET /v1/session/status":
		return M{"uid": s.UID, "verified": true}
	case "GET /v1/recovery_email/status":
		return M{"email": s.Email, "verified": true, "sessionVerified": true}
	case "POST /v1/session/destroy":
		done(c.db.Exec("DELETE FROM sessions WHERE sid = ?", s.SID))
		return M{}
	case "POST /v1/account/device":
		return c.register(s)
	case "GET /v1/account/devices", "GET /v1/account/attached_clients":
		return devices(c.db, s.UID, s.SID, c.path)
	case "POST /v1/account/device/destroy":
		return c.changeDevice(s.UID, false)
	case "GET /v1/account/device/commands":
		return M{"index": 0, "last": true, "messages": []any{}}
	}
	return unsupported()
}
