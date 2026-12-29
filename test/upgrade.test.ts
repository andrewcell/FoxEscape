import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import SQLite from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { scryptSync } from 'node:crypto';
import { AccountSessions, AdminSessions, Records, Sessions } from './entities.ts';
import { openDB, login, random, digest } from './support.ts';

test('upgrading an existing SQLite file preserves logins and Sync records', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'foxescape-upgrade-'));
  const database = join(folder, 'existing.sqlite');
  const original = new SQLite(database);
  const email = 'upgrade@example.invalid';
  try {
    original.exec(readFileSync(new URL('./legacy.sql', import.meta.url), 'utf8'));
    const uid = random(16), sid = random(), device = random(16), hash = digest(random());
    const authPW = random(), salt = random(16);
    const verifier = scryptSync(authPW, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 << 20 });
    const expires = Date.now() + 3600000;
    original.prepare('INSERT INTO users (uid, email, generation, salt, verifier) VALUES (?, ?, ?, ?, ?)')
      .run(uid, email, Date.now(), salt, verifier.toString('hex'));
    original.prepare('UPDATE server_admin SET uid = ? WHERE id = 1').run(uid);
    original.prepare('INSERT INTO account_sessions (hash, uid, expires) VALUES (?, ?, ?)').run(hash, uid, expires);
    original.prepare('INSERT INTO admin_sessions (hash, uid, expires) VALUES (?, ?, ?)').run(digest(random()), uid, expires);
    original.prepare('INSERT INTO sessions (sid, device, uid, hawk, expires) VALUES (?, ?, ?, ?, ?)')
      .run(sid, device, uid, random(), expires);
    const owner = 1;
    original.prepare('INSERT INTO sync_owners VALUES (1, ?, ?, 1)').run(uid, random(16));
    const payload = JSON.stringify({ ciphertext: random() });
    original.exec("INSERT INTO sync_collections VALUES (1, 'bookmarks', 1)");
    original.prepare("INSERT INTO sync_records VALUES (1, 'bookmarks', 'item', ?, NULL, 1, ?)").run(payload, expires);
    original.close();

    const db = await openDB('sqlite:' + database);
    try {
      const account = await login(db, { email, authPW }, false);
      assert.equal(account.uid, uid);
      const web = await db.use(em => em.findOneByOrFail(AccountSessions, { hash }));
      assert.equal(web.uid, uid);
      assert.equal(web.sid, null);
      const admin = await db.use(em => em.findOneByOrFail(AdminSessions, { uid }));
      assert.equal(admin.account_hash, null);
      assert.equal(admin.expires, expires);
      assert.ok(await db.use(em => em.existsBy(Sessions, { uid, sid, device })));
      await db.use(em => em.delete(Sessions, { sid }));
      assert.ok(await db.use(em => em.existsBy(AccountSessions, { hash })));
      assert.match(await db.cli('revoke', email), /Revoked sessions: 3$/);
      assert.equal(await db.use(em => em.countBy(Sessions, { uid })), 0);
      assert.equal(await db.use(em => em.countBy(AccountSessions, { uid })), 0);
      const record = await db.use(em => em.findOneByOrFail(Records, { owner, rid: 'item' }));
      assert.equal(record.payload, payload);
    } finally { await db.close(); }
    const upgraded = new SQLite(database, { readonly: true });
    try {
      const result = upgraded.prepare('SELECT name FROM foxescape_migrations ORDER BY id').all();
      assert.equal(result.length, 10);
      assert.equal(upgraded.prepare("SELECT name FROM sqlite_master WHERE name = 'invites'").get(), undefined);
      assert.deepEqual(result[0], { name: 'Initial1798416000000' });
    } finally { upgraded.close(); }
  } finally {
    if (original.open) original.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
