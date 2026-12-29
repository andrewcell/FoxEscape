package main

import (
	"fmt"
	"strings"
	"unicode/utf16"
)

func (c *request) cookieName(role string) string {
	if strings.HasPrefix(c.root, "https:") {
		return "__Host-foxescape-" + role
	}
	return "foxescape-" + role + "-local"
}

func (c *request) cookie(role, value string) {
	age := 3600
	if value == "" {
		age = 0
	}
	secure := ""
	if strings.HasPrefix(c.root, "https:") {
		secure = "; Secure"
	}
	c.h.Set("Set-Cookie", fmt.Sprintf("%s=%s; HttpOnly; SameSite=Strict; Path=/; Max-Age=%d%s", c.cookieName(role), value, age, secure))
}

func (c *request) webHash(role string) string {
	cookie, e := c.r.Cookie(c.cookieName(role))
	require(e == nil && hex64.MatchString(cookie.Value), 401, 110, "Web session required")
	return digest(cookie.Value)
}

func (c *request) linkedAccount(db DB, uid string) (string, int64) {
	hash := c.webHash("account")
	var web struct{ Expires int64 }
	active := db.Table("account_sessions").Where("hash=? AND uid=? AND expires>?", hash, uid, now())
	require(one(active, &web), 401, 110, "Web session expired")
	return hash, web.Expires
}

func (c *request) manage(role string) any {
	if c.r.Method != "GET" {
		c.origin()
	}
	hash := c.webHash(role)
	table := role + "_sessions"
	var s struct {
		UID         string
		SID         string `gorm:"column:sid"`
		Expires     int64
		AccountHash string
	}
	require(one(c.db.Table(table).Where("hash=? AND expires>?", hash, now()), &s), 401, 110, "Web session expired")
	if role == "admin" {
		if s.AccountHash != "" {
			accountHash, _ := c.linkedAccount(c.db, s.UID)
			check(accountHash == s.AccountHash, 401, 110)
		}
		check(isAdmin(c.db, s.UID), 401, 110)
	}
	if c.route == "POST /api/"+role+"/logout" {
		done(c.db.Exec("DELETE FROM "+table+" WHERE hash=?", hash))
		c.cookie(role, "")
		return M{}
	}
	b := c.body
	switch c.route {
	case "GET /api/account/overview":
		var user account
		done(c.db.Table("users").Where("uid=?", s.UID).Take(&user))
		var records, bytes int64
		collections := make([]M, 0)
		var owner syncOwner
		if one(c.db.Table("sync_owners").Where("uid=?", s.UID), &owner) {
			for _, row := range usage(c.db, owner.Owner) {
				records += row.Total
				bytes += row.Bytes
				// Sync uses hundredths of a second. Dashboard dates use milliseconds.
				collections = append(collections, M{"name": row.Bucket, "records": row.Total, "bytes": row.Bytes, "latest": row.Latest * 10})
			}
		}
		return M{
			"email": user.Email, "created": user.Generation, "admin": isAdmin(c.db, s.UID),
			"webExpires": s.Expires, "devices": devices(c.db, s.UID, s.SID, ""),
			"records": records, "bytes": bytes, "modified": owner.Modified * 10, "collections": collections,
		}
	case "POST /api/account/devices/rename", "POST /api/account/devices/disconnect":
		return c.changeDevice(s.UID, strings.HasSuffix(c.path, "/rename"))
	case "GET /api/admin/overview":
		var users []struct {
			UID, Email           string
			Generation, Sessions int64
		}
		done(c.db.Raw(`SELECT uid,email,generation,(SELECT COUNT(*) FROM sessions s WHERE s.uid=u.uid AND expires>?) AS sessions FROM users u ORDER BY generation,uid`, now()).Scan(&users))
		accounts := make([]M, 0, len(users))
		for _, u := range users {
			accounts = append(accounts, M{"email": u.Email, "uid": u.UID, "created": u.Generation, "admin": u.UID == s.UID, "sessions": u.Sessions})
		}
		var pending []signupRequest
		done(c.db.Table("signup_requests").Select("id,email,created,expires").Where("expires>?", now()).Order("created,id").Find(&pending))
		requests := make([]M, 0, len(pending))
		for _, p := range pending {
			requests = append(requests, M{"id": p.ID, "email": p.Email, "created": p.Created, "expires": p.Expires})
		}
		return M{"accounts": accounts, "requests": requests}
	case "POST /api/admin/devices", "POST /api/admin/devices/rename", "POST /api/admin/devices/disconnect", "POST /api/admin/revoke":
		uid := b.str("uid")
		check(hex32.MatchString(uid))
		if c.path == "/api/admin/revoke" {
			done(c.db.Exec("DELETE FROM sessions WHERE uid=?", uid))
			return M{}
		}
		if c.path == "/api/admin/devices" {
			return devices(c.db, uid, "", "")
		}
		return c.changeDevice(uid, strings.HasSuffix(c.path, "/rename"))
	case "POST /api/admin/add":
		return c.addAccount()
	case "POST /api/admin/approve", "POST /api/admin/reject":
		id := b.str("id")
		check(hex32.MatchString(id))
		if c.path == "/api/admin/approve" {
			approve(c.db, "id", id)
		} else {
			require(done(c.db.Exec("DELETE FROM signup_requests WHERE id=?", id)) == 1, 404, 116, "No pending signup request")
		}
		return M{}
	}
	return unsupported()
}

func touch(db DB, s session) {
	t := now()
	if s.Device == "" || s.Seen > t-60000 {
		return
	}
	done(db.Exec("UPDATE sessions SET seen=? WHERE sid=? AND COALESCE(seen,0)=?", t, s.SID, s.Seen))
}

func (s session) info(current bool, path string) M {
	name := s.Label
	if name == "" {
		name = s.Name
	}
	if path == "/v1/account/attached_clients" {
		return M{"deviceId": s.Device, "deviceType": s.Type, "isCurrentSession": current, "name": name, "lastAccessTime": s.Seen, "userAgent": ""}
	}
	row := M{"id": s.Device, "name": name, "type": s.Type, "lastAccessTime": s.Seen}
	if path == "" {
		row["expires"] = s.Expires
		if current {
			row["isCurrentDevice"] = true
		}
	} else {
		row["isCurrentDevice"] = current
		row["location"] = M{}
		row["availableCommands"] = M{}
		row["pushEndpointExpired"] = false
	}
	return row
}

func devices(db DB, uid, currentSID, path string) []M {
	var rows []session
	done(db.Table("sessions").Select("sid,device,name,label,type,seen,expires").Where("uid=? AND device IS NOT NULL AND expires>?", uid, now()).Order("seen DESC,device ASC").Find(&rows))
	out := make([]M, 0, len(rows))
	for _, s := range rows {
		out = append(out, s.info(currentSID != "" && s.SID == currentSID, path))
	}
	return out
}

func (c *request) register(s session) M {
	b := c.body
	require(b["id"] == nil || b["id"] == "" || b["id"] == s.Device, 400, 123, "Unknown device")
	name, kind := s.Name, s.Type
	if _, ok := b["name"]; ok {
		name = b.str("name")
	}
	if _, ok := b["type"]; ok {
		kind = b.str("type")
	}
	check(strings.TrimSpace(name) != "" && len(utf16.Encode([]rune(name))) <= 256 && kind != "" && len(utf16.Encode([]rune(kind))) <= 32)
	transaction(c.db, func(tx DB) {
		done(tx.Exec("UPDATE sessions SET device=COALESCE(device,?),name=?,type=?,seen=? WHERE sid=?", random(16), name, kind, now(), s.SID))
		check(one(tx.Table("sessions").Where("sid=?", s.SID), &s), 401, 110)
	})
	return s.info(true, c.path)
}

func (c *request) changeDevice(uid string, rename bool) M {
	id := c.body.str("id")
	check(hex32.MatchString(id))
	const where = "uid=? AND device=? AND expires>?"
	t := now()
	if rename {
		name := label(c.body.str("name"))
		transaction(c.db, func(tx DB) {
			done(tx.Exec("UPDATE sessions SET label=? WHERE "+where, name, uid, id, t))
			require(exists(tx.Table("sessions").Where(where, uid, id, t)), 404, 123, "Unknown device")
		})
	} else {
		require(done(c.db.Exec("DELETE FROM sessions WHERE "+where, uid, id, t)) == 1, 404, 123, "Unknown device")
	}
	return M{}
}
