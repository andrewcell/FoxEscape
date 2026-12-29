import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { base64url, compactDecrypt, exportJWK, generateKeyPair } from 'jose';
import { createApp, openDB, random, SYNC } from './support.ts';
import { ANDROID, IOS, mobileFlow, SESSION_SCOPE } from '../mobile.ts';
import { derive, sessionHeader } from '../web/keys.ts';

for (const client_id of [ANDROID, IOS]) {
  test((client_id === IOS ? 'iOS' : 'Android') + ' WebChannel authorization, refresh, device and Sync', async t => {
    const root = 'https://mobile.example.invalid';
    const db = await openDB('sqlite::memory:');
    const server = createApp(db, root);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => { server.close(); await db.close(); });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const local = 'http://127.0.0.1:' + address.port;
    async function call(path: string, body?: object, authorization = '', expected = 200, headers = {}) {
      const res = await fetch(local + path, { method: body ? 'POST' : 'GET', body: JSON.stringify(body),
        headers: { authorization, origin: root, 'content-type': 'application/json', ...headers } });
      assert.equal(res.status, expected, path);
      return res.json();
    }
    const discovery = await call('/.well-known/openid-configuration');
    const url = new URL(discovery.authorization_endpoint);
    const pair = await generateKeyPair('ECDH-ES', { crv: 'P-256' });
    const code_verifier = random(), state = random(16);
    const scope = client_id === IOS ? [SYNC, SESSION_SCOPE, 'profile'].join(' ') : 'profile ' + SYNC;
    url.search = new URLSearchParams({ client_id, state, scope, response_type: 'code', access_type: 'offline',
      context: 'oauth_webchannel_v1', code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(code_verifier).digest('base64url'),
      keys_jwk: base64url.encode(JSON.stringify(await exportJWK(pair.publicKey))) }).toString();
    const flow = mobileFlow(url);
    assert.ok(flow);
    for (const path of ['/oauth', '/oauth/signup', '/oauth/signin', '/oauth/force_auth']) {
      assert.match(await (await fetch(local + path + url.search)).text(), /src="\/client\.js"/);
    }
    for (const suffix of ['&state=duplicate','&redirect_uri=https://example.invalid/','&client_id=fake']) {
      assert.equal(mobileFlow(new URL(url.href + suffix)), undefined);
    }
    const email = 'mobile@example.invalid';
    const keys = await derive(random(), email, root);
    const login = await call('/api/signup', { email, authPW: keys.authPW, setupCode: await db.cli('setup') });
    const auth = await sessionHeader(login.sessionToken);
    const { keys_jwk, ...params } = flow;
    const keys_jwe = await keys.wrap(login.uid, login.generation, keys_jwk);
    await call('/v1/oauth/authorization', { ...params, keys_jwe, scope: scope + ' admin' }, auth, 400);
    const grant = await call('/v1/oauth/authorization', { ...params, keys_jwe }, auth);
    assert.equal(grant.state, state);
    const issue = '/v1/oauth/token';
    const request = { grant_type: 'authorization_code', client_id, code: grant.code, code_verifier };
    await call(issue, { ...request, client_id: client_id === IOS ? ANDROID : IOS }, '', 400);
    await call(issue, { ...request, code_verifier: random() }, '', 400);
    const issued = await call(issue, request, client_id === IOS ? auth : '');
    await call(issue, request, '', 400);
    const { plaintext } = await compactDecrypt(issued.keys_jwe, pair.privateKey);
    const key = JSON.parse(new TextDecoder().decode(plaintext))[SYNC];
    await call('/v1/destroy', { token: issued.access_token });
    const refresh = { grant_type: 'refresh_token', client_id, refresh_token: issued.refresh_token };
    const bearer = 'Bearer ' + refresh.refresh_token;
    assert.ok((await call('/v1/introspect', { token: issued.refresh_token })).active);
    await call(issue, { ...refresh, scope: 'admin' }, '', 403);
    await call('/v1/session/status', undefined, bearer, 401);
    const access = await call(issue, { ...refresh, scope: 'profile' });
    const profile = await call('/v1/profile', undefined, 'Bearer ' + access.access_token);
    assert.equal(profile.email, email);
    assert.equal(typeof profile.avatar, 'string');
    const device = await call('/v1/account/device', { name: 'Phone', type: 'mobile' }, bearer);
    const [own] = await call('/v1/account/devices', undefined, bearer);
    assert.equal(own.isCurrentDevice, true);
    assert.equal(own.id, device.id);
    const sync = await call(issue, { ...refresh, scope: SYNC });
    const token = await call('/1.0/sync/1.5', undefined, 'Bearer ' + sync.access_token, 200, { 'x-keyid': key.kid });
    assert.ok(token.api_endpoint.startsWith(root + '/1.5/'));
    if (client_id === IOS) await call('/v1/destroy', { refresh_token: issued.refresh_token });
    else await call('/v1/account/device/destroy', { id: device.id }, bearer);
    assert.equal((await call('/v1/introspect', { token: issued.refresh_token })).active, false);
    await call(issue, refresh, '', 401);
    await call('/v1/account/devices', undefined, bearer, 401);
    await call('/v1/profile', undefined, 'Bearer ' + access.access_token, 401);
  });
}
