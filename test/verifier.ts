// Optional contract test with the unmodified syncstorage-rs PyFxA verifier.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { createApp, openDB, login, SYNC, CLIENT, random, credentials } from './support.ts';

const { SYNCSTORAGE_SOURCE, PYTHON_BIN = 'python' } = process.env;
assert.ok(SYNCSTORAGE_SOURCE, 'Set SYNCSTORAGE_SOURCE to your syncstorage-rs checkout');
const verifier = resolve(SYNCSTORAGE_SOURCE, 'tokenserver-auth/src/oauth/verify.py');
const db = await openDB('sqlite::memory:');
const app = createApp(db, 'http://127.0.0.1:3030', 'http://127.0.0.1:8000');
app.listen(0, '127.0.0.1');
await once(app, 'listening');
try {
  const address = app.address();
  assert.ok(address && typeof address !== 'string');
  const root = 'http://127.0.0.1:' + address.port;
  const email = 'tester@example.invalid';
  const account = await login(db, { setupCode: await db.cli('setup'), authPW: random(), email }, true);
  const tokens: string[] = [];
  for (const scope of [SYNC, 'profile']) {
    const response = await fetch(root + '/v1/oauth/token', {
      method: 'POST',
      headers: { authorization: 'Bearer fxs_' + credentials(account.sessionToken).id, 'content-type': 'application/json' },
      body: JSON.stringify({ scope, client_id: CLIENT, grant_type: 'fxa-credentials' })
    });
    assert.equal(response.status, 200);
    tokens.push((await response.json()).access_token);
  }
  const child = spawn(PYTHON_BIN, ['-I', '-c', `
import json, sys, runpy
data = json.load(sys.stdin)
client = runpy.run_path(sys.argv[1])['FxaOAuthClient'](data['root'])
resp = json.loads(client.verify_token(data['tokens'][0]))
assert resp['user'] == data['uid'] and resp['generation'] == data['generation']
assert resp['client_id'] == '5882386c6d801776'
assert client.verify_token(data['tokens'][1]) is None
print('PASS syncstorage-rs verify.py: Sync token accepted and profile-only token rejected')
`, verifier], { stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true });
  child.stdin.end(JSON.stringify({ root, uid: account.uid, generation: account.generation, tokens }));
  const [exit] = await once(child, 'exit');
  assert.equal(exit, 0);
} finally {
  app.close();
  await db.close();
}
