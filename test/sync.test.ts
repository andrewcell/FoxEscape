import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { prune, openDB, createApp, credentials, invite, login, random, SYNC, CLIENT } from './support.ts';
import { Records, Batches, Accounts } from './entities.ts';
import { once } from 'node:events';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import Hawk from 'hawk';

for (const url of ['sqlite::memory:', 'filesystem', 's3', process.env.TEST_POSTGRES_URL, process.env.TEST_MYSQL_URL]) {
  if (!url) continue;
  test(url.split(':')[0] + ' storage, isolation, conflicts, batching and revocation', async t => {
    const external = url === 'filesystem' || url === 's3';
    const dir = await mkdtemp(join(tmpdir(), 'foxescape-storage-'));
    const objects = new Map<string, string>();
    let failWrite = false;
    const endpoint = createServer(async (req, res) => {
      assert.match(req.headers.authorization ?? '', /^AWS4-HMAC-SHA256 Credential=test\//);
      const name = req.url!;
      assert.match(name, /^\/test-bucket\/foxescape\/[a-f0-9]{2}\/[a-f0-9]{64}$/);
      if (req.method === 'PUT') {
        if (failWrite) return res.writeHead(503).end();
        let value = '';
        for await (const chunk of req.setEncoding('utf8')) value += chunk;
        objects.set(name, value);
      } else if (req.method === 'DELETE') objects.delete(name);
      else return objects.has(name) ? res.end(objects.get(name)) : res.writeHead(404).end();
      res.end();
    });
    t.after(async () => {
      endpoint.close();
      await rm(dir, { recursive: true, force: true });
    });
    if (url === 's3') {
      endpoint.listen(0, '127.0.0.1');
      await once(endpoint, 'listening');
    }
    const addr = endpoint.address();
    const store = external ? {
      SYNC_STORAGE: url, SYNC_STORAGE_PATH: dir,
      S3_ENDPOINT: 'http://127.0.0.1:' + (addr && typeof addr === 'object' ? addr.port : 0),
      S3_BUCKET: 'test-bucket', S3_ACCESS_KEY_ID: 'test', S3_SECRET_ACCESS_KEY: 'temporary'
    } : undefined;
    const db = await openDB(external ? 'sqlite::memory:' : url, store);
    const origin = 'https://sync.example.invalid';
    const server = createApp(db, origin);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const local = 'http://127.0.0.1:' + address.port;
    const users: string[] = [];
    t.after(async () => {
      server.close();
      for (const uid of users) await db.use(em => em.delete(Accounts, { uid }));
      await db.close();
    });
    async function account() {
      const email = random(8) + '@example.invalid';
      const authPW = random();
      const user = await login(db, { email, authPW, ...(users.length ? { invite: await invite(db, email) } : { setupCode: await db.cli('setup') }) }, true);
      users.push(user.uid);
      const auth = 'Bearer fxs_' + credentials(user.sessionToken).id;
      const oauth = await fetch(local + '/v1/oauth/token', {
        method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' },
        body: JSON.stringify({ grant_type: 'fxa-credentials', client_id: CLIENT, scope: SYNC })
      });
      const access = (await oauth.json()).access_token;
      const kid = user.generation + '-' + Buffer.from(random(16), 'hex').toString('base64url');
      const exchange = (key: string) => fetch(local + '/1.0/sync/1.5', {
        headers: { authorization: 'Bearer ' + access, 'x-keyid': key }
      });
      const token = await (await exchange(kid)).json();
      assert.equal(token.api_endpoint, origin + '/1.5/' + token.uid);
      assert.equal((await exchange(user.generation + '-' + 'A'.repeat(22))).status, 401);
      const overview = async () => {
        const login = await fetch(local + '/api/account/login', {
          method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email, authPW })
        });
        assert.equal(login.status, 200);
        const cookie = login.headers.get('set-cookie')!.split(';')[0];
        return (await fetch(local + '/api/account/overview', { headers: { cookie } })).json();
      };
      return { ...token, auth, overview };
    }
    const user = await account(), other = await account();
    const base = '/1.5/' + user.uid;
    const sign = (method: string, path: string, creds = user, payload?: string) =>
      Hawk.client.header(origin + base + path, method, { credentials: { id: creds.id, key: creds.key, algorithm: 'sha256' },
        payload, contentType: 'application/json' }).header;
    async function call(method: string, path: string, data?: unknown, expected = 200,
      headers: Record<string, string> = {}) {
      const body = JSON.stringify(data);
      const res = await fetch(local + base + path, { method, body, headers: {
        'content-type': 'application/json', authorization: sign(method, path, user, body), ...headers
      } });
      assert.equal(res.status, expected, method + ' ' + path + ' returned ' + res.status);
      assert.ok(res.headers.get('x-weave-timestamp'));
      return res;
    }
    const path = '/storage/bookmarks';
    const all = '/info/collections';
    const replay = sign('GET', all);
    await call('GET', all, undefined, 200, { authorization: replay });
    await call('GET', all, undefined, 401, { authorization: replay });
    await call('GET', all, undefined, 401, { authorization: sign('GET', all, other) });
    const first = await (await call('PUT', path + '/aaa', { payload: 'first' })).json();
    await call('PUT', path + '/aaa', { payload: 'bad' }, 401,
      { authorization: sign('PUT', path + '/aaa', user, 'another payload') });
    if (external) {
      const [row] = await db.use(em => em.find(Records));
      assert.equal(row.payload, '');
      assert.ok(row.object_key);
      const name = 'foxescape/' + row.object_key.slice(0, 2) + '/' + row.object_key;
      assert.equal(url === 's3' ? objects.get('/test-bucket/' + name) :
        await readFile(join(dir, name), 'utf8'), 'first');
      if (url === 's3') {
        failWrite = true;
        await call('PUT', path + '/aaa', { payload: 'interrupted' }, 500);
        failWrite = false;
      }
      await call('PUT', path + '/aaa', { sortindex: 1 });
      assert.equal((await (await call('GET', path + '/aaa')).json()).payload, 'first');
      assert.deepEqual(await (await call('GET', '/info/collection_usage')).json(), { bookmarks: 5 / 1024 });
    }
    const beforeRace = external ? (await (await call('GET', all)).json()).bookmarks : first;
    const overview = await user.overview();
    assert.equal(overview.modified, Math.round(beforeRace * 1000));
    assert.deepEqual(overview.collections, [{ name: 'bookmarks', records: 1, bytes: 5, latest: overview.modified }]);
    assert.deepEqual((await other.overview()).collections, []);
    const race = await Promise.all(['v2','v3'].map(payload => {
      const body = JSON.stringify({payload});
      return fetch(local + base + path + '/aaa', { method: 'PUT', body, headers: {
        'content-type':'application/json', 'x-if-unmodified-since': String(beforeRace),
        authorization: sign('PUT', path + '/aaa', user, body) } });
    }));
    assert.deepEqual(race.map(r => r.status).sort(), [200,412]);
    const last = (await (await call('GET', all)).json()).bookmarks;
    await call('GET', path, undefined, 304, { 'x-if-modified-since': String(last) });
    const batch = (await (await call('POST', path + '?batch=true', [{id:'bbb',payload:'second'}], 202)).json()).batch;
    assert.deepEqual(await (await call('GET', path)).json(), ['aaa']);
    if (external) {
      const [row] = await db.use(em => em.find(Batches));
      assert.equal(row.items, '');
      assert.ok(row.object_key);
    }
    const commit = path + '?batch=' + batch + '&commit=true';
    await call('POST', commit, [{id:'ccc',payload:'third',sortindex:5}]);
    await call('POST', commit, [], 400);
    const page = await call('GET', path + '?sort=index&limit=1');
    assert.equal(page.headers.get('x-weave-next-offset'), '1');
    assert.deepEqual(await page.json(), ['ccc']);
    const newer = await (await call('GET', path + '?full=1&newer=' + last)).json();
    assert.equal(newer.length, 2);
    assert.deepEqual(newer.map((row: { payload: string }) => row.payload), ['second','third']);
    assert.equal(newer[0].modified, newer[1].modified);
    await call('DELETE', path + '?ids=bbb,ccc');
    assert.deepEqual(await (await call('GET', path)).json(), ['aaa']);
    await call('PUT', path + '/aaa', {ttl: 0});
    await call('GET', path + '/aaa', undefined, 404);
    await call('DELETE', '/storage');
    assert.deepEqual(await (await call('GET', all)).json(), {});
    if (external) {
      await prune(db);
      assert.equal(objects.size, 0);
      assert.equal((await readdir(dir, { recursive: true })).filter(n => /[0-9a-f]{64}$/.test(n)).length, 0);
    }
    await fetch(local + '/v1/session/destroy', {method:'POST',headers:{authorization:user.auth}});
    await call('GET', all, undefined, 401);
  });
}
