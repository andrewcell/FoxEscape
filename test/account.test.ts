import { Accounts, SignupRequests, Codes, Tokens } from './entities.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { base64url, compactDecrypt, exportJWK, generateKeyPair } from 'jose';
import Hawk from 'hawk';
import { openDB, createApp, CLIENT, credentials, digest, prune, random, SYNC } from './support.ts';
import { derive, sessionHeader } from '../web/keys.ts';

for (const url of ['sqlite::memory:', process.env.TEST_POSTGRES_URL, process.env.TEST_MYSQL_URL]) {
  if (!url) continue;
  test(url.split(':')[0] + ' account and Sync token lifecycle', async t => {
    const db = await openDB(url);
    const email = 'test-' + random(8) + '@example.invalid';
    const root = 'https://accounts.example.invalid';
    const app = createApp(db, root, 'https://sync.example.invalid');
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
    t.after(async () => {
      app.close();
      await db.use(em => em.delete(Accounts, { email }));
      await db.use(em => em.delete(SignupRequests, { email }));
      await db.close();
    });
    const address = app.address();
    assert.ok(address && typeof address !== 'string');
    const port = address.port;
    async function call(path: string, data?: object, auth = '', expected = 200) {
      const response = await fetch('http://127.0.0.1:' + port + path, {
        method: data ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', Origin: root, Authorization: auth },
        body: data && JSON.stringify(data)
      });
      assert.equal(response.status, expected, path + ' returned ' + response.status);
      return response.json();
    }
    const config = await call('/.well-known/fxa-client-configuration');
    assert.equal(config.sync_tokenserver_base_url, 'https://sync.example.invalid');
    assert.deepEqual(await call('/v1/jwks'), { keys: [] });
    const password = random(24);
    const keys = await derive(password, email, root);
    const input = { email, authPW: keys.authPW, setupCode: await db.cli('setup') };
    await call('/api/signup', { ...input, setupCode: random(20) }, '', 403);
    const account = await call('/api/signup', input);
    // A repeat signup reveals nothing about the address and changes nothing.
    assert.deepEqual(await call('/api/signup', { ...input, authPW: random() }, '', 202), { pending: true });
    assert.equal(await db.use(em => em.countBy(SignupRequests)), 0);
    await call('/api/login', { email, authPW: random() }, '', 401);
    const second = await call('/api/login', { email: email.toUpperCase(), authPW: keys.authPW });
    assert.equal(account.uid, second.uid);
    assert.notEqual(second.sessionToken, account.sessionToken);
    const auth = await sessionHeader(account.sessionToken);
    const other = await sessionHeader(second.sessionToken);
    const creds = credentials(account.sessionToken);
    assert.equal(auth, 'Bearer fxs_' + creds.id);
    const hawk = Hawk.client.header(root + '/v1/session/status', 'GET', {
      credentials: { ...creds, key: creds.key as unknown as string }
    }).header;
    await call('/v1/session/status', undefined, hawk);
    await call('/v1/session/status', undefined, hawk, 401);
    await call('/v1/session/status', undefined, 'Bearer fxs_' + random(), 401);

    const pair = await generateKeyPair('ECDH-ES');
    const jwk = base64url.encode(JSON.stringify(await exportJWK(pair.publicKey)));
    const jwe = await keys.wrap(account.uid, account.generation, jwk);
    const unwrap = async (value: string) => {
      const { plaintext } = await compactDecrypt(value, pair.privateKey);
      return JSON.parse(new TextDecoder().decode(plaintext))[SYNC];
    };
    const scoped = await unwrap(jwe);
    assert.equal(base64url.decode(scoped.k).length, 64);
    assert.equal(scoped.kid.slice(0, 14), account.generation + '-');
    const keys2 = await derive(password, email, root);
    assert.deepEqual(await unwrap(await keys2.wrap(second.uid, second.generation, jwk)), scoped);
    const verifier = random();
    const params = { client_id: CLIENT, code_challenge_method: 'S256', state: random(16),
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), keys_jwe: jwe, scope: SYNC + ' profile' };
    const grant = await call('/v1/oauth/authorization', params, auth);
    const path = '/v1/oauth/token';
    const exchange = { client_id: CLIENT, grant_type: 'authorization_code', code_verifier: verifier, code: grant.code };
    const expired = await call('/v1/oauth/authorization', params, auth);
    await db.use(em => em.update(Codes, { hash: digest(expired.code) }, { expires: 0 }));
    await call(path, { ...exchange, code: expired.code }, auth, 400);
    await call(path, { ...exchange, code_verifier: random() }, auth, 400);
    await call(path, exchange, other, 400);
    const token = await call(path, exchange, auth);
    assert.equal(token.keys_jwe, jwe);
    await call(path, exchange, auth, 400);
    const bearer = 'Bearer ' + token.access_token;
    assert.equal((await call('/v1/profile', undefined, bearer)).email, email);
    const request = { grant_type: 'fxa-credentials', scope: SYNC, client_id: CLIENT };
    await call(path, { ...request, scope: 'admin' }, auth, 403);
    const access = (await call(path, request, auth)).access_token;
    await call('/v1/profile', undefined, 'Bearer ' + access, 403);
    assert.deepEqual(await call('/v1/verify', { token: access }), {
      user: account.uid, client_id: CLIENT, scope: [SYNC], generation: account.generation
    });
    const device = { name: '테스트 PC', type: 'desktop' };
    await call('/v1/account/device', device, auth);
    await call('/v1/account/device', device, other);
    const devices = await call('/v1/account/devices', undefined, other);
    assert.equal(devices.length, 2);
    assert.equal(devices.filter((d: { isCurrentDevice: boolean }) => d.isCurrentDevice).length, 1);
    await call('/v1/oauth/destroy', { client_id: CLIENT, token: token.access_token });
    await call('/v1/verify', { token: token.access_token }, '', 401);
    const expiring = (await call(path, request, auth)).access_token;
    await db.use(em => em.update(Tokens, { hash: digest(expiring) }, { expires: 0 }));
    await call('/v1/verify', { token: expiring }, '', 401);
    await prune(db);
    await call('/v1/session/destroy', {}, auth);
    await call('/v1/verify', { token: access }, '', 401);
    await call('/v1/session/status', undefined, auth, 401);
    assert.equal((await call('/v1/account/devices', undefined, other)).length, 1);
  });
}
