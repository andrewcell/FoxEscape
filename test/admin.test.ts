import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApp, openDB, digest, login, needsSetup, prune, random } from './support.ts';
import { Accounts, AdminSessions, Invitations, Sessions, ServerAdmin } from './entities.ts';

test('Sync signup requires the current setup code and consumes it once', async t => {
  const db = await openDB('sqlite::memory:');
  t.after(() => db.close());
  const input = { email: 'sync@example.invalid', authPW: random(), invite: '' };
  await assert.rejects(login(db, input, true), /403/);
  const old = await db.cli('setup');
  const setupCode = await db.cli('setup');
  assert.match(setupCode, /^[0-9a-f]{40}$/);
  await assert.rejects(login(db, { ...input, setupCode: old }, true), /403/);
  const user = await login(db, { ...input, setupCode }, true);
  await assert.rejects(db.cli('setup'), /Setup already completed/);
  await assert.rejects(login(db, { ...input, email: 'second@example.invalid', setupCode }, true), /403/);
  assert.ok(await db.use(em => em.existsBy(ServerAdmin, { id: 1, uid: user.uid })));
  assert.equal(await needsSetup(db), false);
  assert.equal(await db.use(em => em.countBy(AdminSessions)), 0);
});

for (const url of ['sqlite::memory:', process.env.TEST_POSTGRES_URL, process.env.TEST_MYSQL_URL]) {
  if (!url) continue;
  test(url.split(':')[0] + ' atomic setup, admin authorization, invitations and revocation', async t => {
    const db = await openDB(url);
    const origin = 'https://accounts.example.invalid';
    const server = createApp(db, origin);
    const users = [0, 1].map(() => ({ email: random(8) + '@example.invalid', authPW: random() }));
    t.after(async () => {
      server.close();
      for (const { email } of users) {
        await db.use(em => em.delete(Invitations, { email }));
        await db.use(em => em.delete(Accounts, { email }));
      }
      await db.close();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const root = 'http://127.0.0.1:' + address.port;
    async function api(path: string, data?: object, cookie = '', from = origin) {
      const res = await fetch(root + '/api/' + path, {
        method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
        headers: { origin: from, 'content-type': 'application/json', cookie }
      });
      const header = res.headers.get('set-cookie') ?? '';
      return { status: res.status, body: await res.json(), header, cookie: header.split(';')[0] };
    }
    assert.equal((await fetch(root + '/admin')).status, 200);
    assert.equal((await api('setup')).body.needsSetup, true, 'use an empty test database');
    assert.equal((await api('admin/overview')).status, 401);
    assert.equal((await api('admin/setup', users[0], '', 'https://other.invalid')).status, 403);
    assert.equal((await api('admin/setup', users[0])).status, 403);
    const setupCode = await db.cli('setup');
    assert.deepEqual((await api('setup')).body, { needsSetup: true });
    const attempts = await Promise.all(users.map(user => api('admin/setup', { ...user, setupCode })));
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
    const i = attempts.findIndex(r => r.status === 200);
    const owner = users[i], member = users[1-i];
    const { cookie, header, body } = attempts[i];
    assert.deepEqual(body, {});
    assert.match(header, /^__Host-foxescape-admin=[a-f0-9]{64}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=3600; Secure$/);
    assert.equal((await api('setup')).body.needsSetup, false);
    assert.equal(await db.use(em => em.countBy(Sessions)), 0);
    const overview = () => api('admin/overview', undefined, cookie);
    const initial = (await overview()).body;
    assert.equal(initial.accounts.length, 1);
    assert.equal(initial.accounts[0].admin, true);
    assert.equal(initial.accounts[0].email, owner.email);
    assert.deepEqual(Object.keys(initial.accounts[0]).sort(), ['admin','created','email','sessions','uid']);
    assert.equal((await api('signup', member)).status, 403);
    const email = member.email;
    assert.equal((await api('admin/invite', { email })).status, 401);
    assert.equal((await api('admin/invite', { email }, cookie, 'https://other.invalid')).status, 403);
    const issue = async () => (await api('admin/invite', { email }, cookie)).body.code;
    const first = await issue();
    assert.match(first, /^[0-9a-f]{40}$/);
    assert.deepEqual(Object.keys((await overview()).body.invitations[0]).sort(), ['email','expires']);
    assert.equal((await api('admin/cancel', { email }, cookie)).status, 200);
    assert.equal((await api('signup', { ...member, invite: first })).status, 403);
    const old = await issue();
    const invite = await issue();
    assert.equal((await api('signup', { ...member, invite: old })).status, 403);
    assert.equal((await api('admin/setup', { ...member, invite })).status, 409);
    const signed = await api('signup', { ...member, invite, admin: true });
    assert.equal(signed.status, 200);
    assert.equal((await api('admin/login', member)).status, 403);
    assert.equal((await api('admin/overview', undefined, '__Host-foxescape-admin=' + signed.body.sessionToken)).status, 401);
    const accounts = (await overview()).body.accounts;
    assert.equal(accounts.filter((a: { admin: boolean }) => a.admin).length, 1);
    assert.equal(accounts.find((a: { email: string }) => a.email === email).sessions, 1);
    assert.equal((await api('admin/revoke', { uid: signed.body.uid }, cookie)).status, 200);
    assert.equal(await db.use(em => em.countBy(Sessions)), 0);
    assert.equal((await api('admin/logout', {}, cookie)).status, 200);
    assert.equal((await overview()).status, 401);
    assert.equal((await api('admin/login', { ...owner, authPW: random() })).status, 401);
    const again = await api('admin/login', owner);
    assert.equal(again.status, 200);
    const hash = digest(again.cookie.split('=')[1]);
    await db.use(em => em.update(AdminSessions, { hash }, { expires: 0 }));
    assert.equal((await api('admin/overview', undefined, again.cookie)).status, 401);
    await prune(db);
    assert.equal(await db.use(em => em.countBy(AdminSessions)), 0);
  });
}
