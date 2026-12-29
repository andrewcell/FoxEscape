import { once } from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, openDB, CLIENT, credentials, digest, invite, login, prune, random, SYNC } from './support.ts';
import { Accounts, AccountSessions, AdminSessions, Owners, Collections, Records, Sessions, StorageGrants } from './entities.ts';

test('ordinary visits open My account and Firefox Sync requests open the WebChannel client', async t => {
  const db = await openDB('sqlite::memory:');
  t.after(() => db.close());
  const root = await db.start();
  const page = async (path: string) => {
    const response = await fetch(root + path);
    assert.equal(response.status, 200);
    return response.text();
  };
  const account = await page('/settings');
  assert.match(account, /src="\/account\.js"/);
  assert.doesNotMatch(account, /src="\/client\.js"|href="\/"/);
  const entry = '?service=sync&context=oauth_webchannel_v1';
  for (const path of ['/', '/?entrypoint=preferences', '/?service=sync', '/signin', '/signup', '/oauth',
    '/oauth/signup', '/oauth/force_auth', '/oauth/signin', '/settings' + entry, '/' + entry + '&service=other',
    '/' + entry + '&client_id=unknown', '/?context=oauth_webchannel_v1&service=relay']) {
    assert.equal(await page(path), account, path);
  }
  for (const path of ['/' + entry + '&client_id=' + CLIENT, '/signup' + entry, '/signin' + entry,
    '/?service=sync&context=fx_desktop_v3', '/oauth?context=oauth_webchannel_v1&client_id=' + CLIENT +
      '&scope=' + encodeURIComponent(SYNC + ' profile')]) {
    assert.match(await page(path), /src="\/client\.js"/, path);
  }
});

for (const url of ['sqlite::memory:', process.env.TEST_POSTGRES_URL, process.env.TEST_MYSQL_URL]) {
  if (!url) continue;
  test(url.split(':')[0] + ' account dashboard and device lifecycle', async t => {
    const db = await openDB(url);
    const origin = 'https://foxescape.example.invalid';
    const server = createApp(db, origin);
    const owner = { email: random(8) + '@example.invalid', authPW: random() };
    const user = { email: random(8) + '@example.invalid', authPW: random() };
    t.after(async () => {
      server.close();
      for (const { email } of [user, owner]) await db.use(em => em.delete(Accounts, { email }));
      await db.close();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const root = 'http://127.0.0.1:' + address.port;
    const logo = await fetch(root + '/logo.svg');
    assert.equal(logo.headers.get('content-type'), 'image/svg+xml');
    const vector = await logo.text();
    assert.match(vector, /<path\b/);
    assert.doesNotMatch(vector, /<image\b|data:image/);
    assert.equal((await fetch(root + '/logo.png')).headers.get('content-type'), 'image/png');
    for (const path of ['/settings', '/settings/clients', '/connect_another_device', '/panel.css', '/account.js']) {
      assert.equal((await fetch(root + path)).status, 200);
    }
    async function call(path: string, data?: object, credential = '', expected = 200, from = origin) {
      const response = await fetch(root + path, {
        method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
        headers: { 'content-type': 'application/json', origin: from,
          ...(credential.startsWith('Bearer ') ? { authorization: credential } : { cookie: credential }) }
      });
      assert.equal(response.status, expected, path + ' returned ' + response.status);
      return { body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '' };
    }
    const browser = '/api/account/';
    const overview = browser + 'overview';
    const rename = browser + 'devices/rename', disconnect = browser + 'devices/disconnect';
    const register = '/v1/account/device';
    const session = '/v1/session/status';
    const auth = (token: string) => 'Bearer fxs_' + credentials(token).id;
    const admin = await login(db, { ...owner, setupCode: await db.cli('setup') }, true);
    const first = await login(db, { ...user, invite: await invite(db, user.email), deviceName: 'Lab PC' }, true);
    const second = await login(db, user, false);
    const a = auth(first.sessionToken), b = auth(second.sessionToken);
    const { cookie: account, body } = await call(browser + 'login', user);
    assert.deepEqual(body, {});
    assert.match(account, /^__Host-foxescape-account=[a-f0-9]{64}$/);
    const { cookie: panel } = await call('/api/admin/login', owner);
    await call(overview, undefined, panel, 401);
    await call('/api/admin/overview', undefined, account, 401);
    await call(overview, undefined, a, 401);
    await call(browser + 'firefox', {}, a, 401);
    await call(session, undefined, account, 401);
    await call(browser + 'login', user, '', 403, 'https://other.invalid');
    const empty = (await call(overview, undefined, account)).body;
    assert.deepEqual(empty.devices, []);
    assert.deepEqual(empty.collections, []);
    assert.equal(empty.modified, 0);
    assert.ok(empty.webExpires > Date.now() && empty.webExpires <= Date.now() + 3600000);
    assert.equal(await db.use(em => em.countBy(Sessions, { uid: first.uid })), 2);

    const device = { name: 'Firefox', type: 'desktop' };
    const { id: other } = (await call(register, device, auth(admin.sessionToken))).body;
    const { id } = (await call(register, device, a)).body;
    const next = (await call(register, device, b)).body.id;
    await call(browser + 'firefox', {}, a, 403, 'https://other.invalid');
    await call(browser + 'firefox', { uid: admin.uid }, '', 401);
    const linked = await call(browser + 'firefox', { uid: admin.uid }, a);
    assert.deepEqual(linked.body, { admin: false });
    const current = (await call(overview, undefined, linked.cookie)).body;
    assert.equal(current.email, user.email);
    assert.deepEqual(current.devices.filter((d: { isCurrentDevice?: boolean }) => d.isCurrentDevice)
      .map((d: { id: string }) => d.id), [id]);
    assert.ok(current.devices.every((d: object) => !('sid' in d)));
    await call('/api/admin/overview', undefined, linked.cookie, 401);
    const linkedB = await call(browser + 'firefox', {}, b);
    await call(browser + 'logout', {}, linkedB.cookie);
    await call(overview, undefined, linkedB.cookie, 401);
    await call(session, undefined, b);
    assert.notEqual(id, next);
    const list = async () => (await call(overview, undefined, account)).body;
    const profile = await list();
    assert.equal(profile.email, user.email);
    assert.equal(profile.admin, false);
    assert.equal(profile.devices.length, 2);
    assert.deepEqual(Object.keys(profile.devices[0]).sort(), ['expires', 'id', 'lastAccessTime', 'name', 'type']);
    assert.ok(profile.devices.some((d: { name: string }) => d.name === 'Lab PC'));
    await call(rename, { id: other, uid: admin.uid, name: 'test' }, account, 404);
    await call(disconnect, { id: other, uid: admin.uid }, account, 404);
    await call(register + '/destroy', { id: other }, a, 404);
    await call(disconnect, { id }, account, 403, 'https://other.invalid');
    await call(rename, { id, name: ' ' }, account, 400);
    await call(rename, { id, name: 'x'.repeat(81) }, account, 400);
    await call(rename, { id, name: '작업실' }, account);
    assert.equal((await call(register, { id, name: 'Updated Firefox' }, a)).body.name, '작업실');
    const uid = first.uid;
    assert.equal((await call('/api/admin/devices', { uid }, panel)).body.length, 2);
    await call('/api/admin/devices/rename', { uid, id: next, name: '노트북' }, panel);
    await call('/api/admin/devices/disconnect', { uid: admin.uid, id }, panel, 404);

    const token = (await call('/v1/oauth/token', {
      grant_type: 'fxa-credentials', client_id: CLIENT, scope: SYNC
    }, a)).body.access_token;
    const grant = (await fetch(root + '/1.0/sync/1.5', {
      headers: { Authorization: 'Bearer ' + token, 'X-KeyID': first.generation + '-' + Buffer.from(random(16),'hex').toString('base64url') }
    }));
    assert.equal(grant.status, 200);
    const ownerKey = (await grant.json()).uid;
    const bucket = 'bookmarks';
    await db.transaction(async em => {
      assert.ok(await em.existsBy(Owners, { uid, owner: ownerKey }));
      await em.insert(Collections, { owner: ownerKey, bucket, modified: 1 });
      await em.insert(Records, { owner: ownerKey, bucket, rid: 'test', payload: '테스트', expires: Date.now()+60000, modified: 1 });
      await em.insert(Records, { owner: ownerKey, bucket, rid: 'expired', payload: 'expired', expires: 1, modified: 2 });
    });
    await call(disconnect, { id }, account);
    await call(overview, undefined, linked.cookie, 401);
    await call(browser + 'firefox', {}, a, 401);
    await call(session, undefined, a, 401);
    await call('/v1/verify', { token }, '', 401);
    assert.equal(await db.use(em => em.countBy(StorageGrants, { token_hash: digest(token) })), 0);
    await call(session, undefined, b);
    const after = await list();
    assert.equal(after.records, 1);
    assert.equal(after.bytes, Buffer.byteLength('테스트'));
    assert.deepEqual(after.collections, [{ name: bucket, records: 1, bytes: after.bytes, latest: 10 }]);
    const adminWeb = await call(browser + 'login', owner);
    assert.deepEqual((await call(overview, undefined, adminWeb.cookie)).body.collections, []);
    const adminOverview = '/api/admin/overview';
    const proof = { ...owner, linkAccount: true };
    await call(adminOverview, undefined, adminWeb.cookie, 401);
    await call('/api/admin/login', { ...user, linkAccount: true }, account, 403);
    await call('/api/admin/login', proof, account, 401);
    await call('/api/admin/login', { ...proof, authPW: random() }, adminWeb.cookie, 401);
    const paired = await call('/api/admin/login', proof, adminWeb.cookie);
    const both = adminWeb.cookie + '; ' + paired.cookie;
    await call(adminOverview, undefined, both);
    await call(adminOverview, undefined, paired.cookie, 401);
    await call(adminOverview, undefined, account + '; ' + paired.cookie, 401);
    const account_hash = digest(adminWeb.cookie.split('=')[1]);
    const web = await db.use(em => em.findOneByOrFail(AccountSessions, { hash: account_hash }));
    assert.equal((await db.use(em => em.findOneByOrFail(AdminSessions, { account_hash }))).expires, web.expires);
    await db.use(em => em.update(AccountSessions, { hash: account_hash }, { expires: 0 }));
    await call(adminOverview, undefined, both, 401);
    await db.use(em => em.update(AccountSessions, { hash: account_hash }, { expires: web.expires }));
    await call(browser + 'logout', {}, both);
    await call(adminOverview, undefined, both, 401);
    assert.equal(await db.use(em => em.countBy(AdminSessions, { account_hash })), 0);
    const firefox = await call(browser + 'firefox', {}, auth(admin.sessionToken));
    assert.equal(firefox.body.admin, true);
    await call(adminOverview, undefined, firefox.cookie, 401);
    const linkedAdmin = await call('/api/admin/login', proof, firefox.cookie);
    const signedIn = firefox.cookie + '; ' + linkedAdmin.cookie;
    await call(adminOverview, undefined, signedIn);
    assert.deepEqual(after.devices.map((d: { name: string }) => d.name), ['노트북']);
    await call('/api/admin/devices/disconnect', { uid, id: next }, panel);
    await call(session, undefined, b, 401);
    assert.equal((await list()).devices.length, 0);
    await call(register + '/destroy', { id: other }, auth(admin.sessionToken));
    await call(session, undefined, auth(admin.sessionToken), 401);
    await call(adminOverview, undefined, signedIn, 401);
    await call(adminOverview, undefined, panel);
    await call(browser + 'logout', {}, account);
    await call(overview, undefined, account, 401);
    const fresh = (await call(browser + 'login', user)).cookie;
    await db.use(em => em.update(AccountSessions, { uid }, { expires: 0 }));
    await call(overview, undefined, fresh, 401);
    await prune(db);
    assert.equal(await db.use(em => em.countBy(AccountSessions, { uid })), 0);
  });
}
