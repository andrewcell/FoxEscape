package main

import (
	"crypto/sha256"
	"encoding/base64"
	"math"
	"regexp"
	"slices"
	"strings"
)

const (
	desktop      = "5882386c6d801776"
	syncScope    = "https://identity.mozilla.com/apps/oldsync"
	sessionScope = "https://identity.mozilla.com/tokens/session"
)

var (
	challengeRE = regexp.MustCompile(`^[\w-]{43}$`)
	stateRE     = regexp.MustCompile(`^[\w-]{16,128}$`)
	jweRE       = regexp.MustCompile(`^[\w-]+\.\.[\w-]+\.[\w-]+\.[\w-]+$`)
	verifierRE  = regexp.MustCompile(`^[A-Za-z0-9._~-]{43,128}$`)
)

func mobile(client string) bool { return client == "a2270f727f45f648" || client == "1b1a3e44c54fbb58" }

func mobileScope(scope string) bool {
	list := strings.Split(scope, " ")
	if len(scope) > 255 || !slices.Contains(list, syncScope) || !slices.Contains(list, "profile") {
		return false
	}
	for _, v := range list {
		if v != syncScope && v != "profile" && v != sessionScope {
			return false
		}
	}
	return true
}

func scopes(requested, allowed string) string {
	grants := strings.Fields(allowed)
	list := []string{}
	for _, v := range strings.Fields(requested) {
		check(slices.Contains(grants, v), 403, 110)
		if v != sessionScope && !slices.Contains(list, v) {
			list = append(list, v)
		}
	}
	check(len(list) > 0, 403, 110)
	return strings.Join(list, " ")
}

func (c *request) authorize(s session) M {
	b := c.body
	client, challenge, state, jwe, scope := b.str("client_id"), b.str("code_challenge"), b.str("state"), b.str("keys_jwe"), b.str("scope")
	check(b.str("code_challenge_method") == "S256" && challengeRE.MatchString(challenge) && stateRE.MatchString(state) && len(jwe) < 4096 && jweRE.MatchString(jwe))
	check(client == desktop && scope == syncScope+" profile" || mobile(client) && mobileScope(scope))
	code := random(32)
	insert(c.db, "codes", M{"hash": digest(code), "sid": s.SID, "client_id": client, "scope": scope, "challenge": challenge, "jwe": jwe, "expires": now() + 120000})
	return M{"code": code, "state": state}
}

type grant struct {
	SID                             string `gorm:"column:sid"`
	ClientID, Scope, Challenge, Jwe string
	Expires                         int64
}

func (c *request) issue(s session) M {
	b := c.body
	client := b.str("client_id")
	check(mobile(client) || client == desktop && s.SID != "")
	out := M{}
	transaction(c.db, func(tx DB) {
		t := now()
		var g grant
		switch b.str("grant_type") {
		case "authorization_code":
			code, ok := b["code"].(string)
			v := b.str("code_verifier")
			check(ok && verifierRE.MatchString(v))
			sum := sha256.Sum256([]byte(v))
			challenge := base64.RawURLEncoding.EncodeToString(sum[:])
			hash := digest(code)
			found := one(tx.Table("codes").Where("hash=? AND expires>?", hash, t), &g)
			if g.ClientID == "" {
				g.ClientID = desktop
			}
			if g.Scope == "" {
				g.Scope = syncScope + " profile"
			}
			require(found && g.Challenge == challenge && g.ClientID == client && (s.SID == "" || s.SID == g.SID) && done(tx.Exec("DELETE FROM codes WHERE hash=?", hash)) == 1, 400, 110, "Invalid grant")
			out["keys_jwe"] = g.Jwe
			if mobile(client) {
				var active session
				check(one(tx.Table("sessions").Where("sid=? AND expires>?", g.SID, t), &active), 401, 110)
				refresh := random(32)
				out["refresh_token"] = refresh
				insert(tx, "refresh_tokens", M{"sid": g.SID, "hash": digest(refresh), "client_id": client, "scope": g.Scope, "expires": active.Expires})
			}
		case "refresh_token":
			token, ok := b["refresh_token"].(string)
			check(ok && mobile(client))
			check(one(tx.Table("refresh_tokens").Where("hash=? AND client_id=? AND expires>?", digest(token), client, t), &g) && exists(tx.Table("sessions").Where("sid=? AND expires>?", g.SID, t)), 401, 110)
			requested := g.Scope
			if b["scope"] != nil {
				requested, ok = b["scope"].(string)
				check(ok)
			}
			g.Scope = scopes(requested, g.Scope)
		case "fxa-credentials":
			scope, ok := b["scope"].(string)
			check(ok && client == desktop && s.SID != "")
			g.SID = s.SID
			g.Scope = scopes(scope, syncScope+" profile profile:uid")
		default:
			check(false)
		}
		ttl := int64(3600)
		if n, ok := b["ttl"].(float64); ok && n > 0 && n < 3600 && math.Trunc(n) == n {
			ttl = int64(n)
		}
		token := random(32)
		insert(tx, "tokens", M{"hash": digest(token), "sid": g.SID, "scope": g.Scope, "client_id": client, "expires": t + ttl*1000})
		out["access_token"] = token
		out["scope"] = g.Scope
		out["token_type"] = "bearer"
		out["expires_in"] = ttl
	})
	return out
}

func mobileSession(db DB, token string) session {
	var s session
	if hex64.MatchString(token) {
		t := now()
		done(db.Raw(`SELECT s.*,u.email FROM refresh_tokens t JOIN sessions s ON s.sid=t.sid JOIN users u ON u.uid=s.uid
 WHERE t.hash=? AND t.expires>? AND s.expires>?`, digest(token), t, t).Scan(&s))
	}
	return s
}

type access struct {
	UID, Email, ClientID, Scope string
	Generation, Expires, Expiry int64
}

func (t access) has(scope string) bool { return slices.Contains(strings.Fields(t.Scope), scope) }

func verify(db DB, token string) access {
	var a access
	t := now()
	require(hex64.MatchString(token) && done(db.Raw(`SELECT u.uid,u.email,u.generation,t.scope,t.client_id,t.expires,s.expires AS expiry
 FROM tokens t JOIN sessions s ON s.sid=t.sid JOIN users u ON u.uid=s.uid
 WHERE t.hash=? AND t.expires>? AND s.expires>?`, digest(token), t, t).Scan(&a)) == 1, 401, 110, "Invalid token")
	if a.ClientID == "" {
		a.ClientID = desktop
	}
	a.Expires = min(a.Expires, a.Expiry)
	return a
}
