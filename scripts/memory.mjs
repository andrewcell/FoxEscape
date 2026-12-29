import { execFileSync, spawn } from 'node:child_process';
import { hkdfSync } from 'node:crypto';
import Hawk from 'hawk';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

function resident(pid) {
  if (process.platform === 'win32') {
    const line = execFileSync('tasklist', ['/fi', 'PID eq ' + pid, '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
    const kb = line.trim().split('","').at(-1).replace(/\D/g, '');
    if (!Number(kb)) throw Error('Cannot measure working set');
    return Number(kb) / 1024;
  }
  if (process.platform === 'linux') return Number(readFileSync('/proc/' + pid + '/status', 'utf8').match(/VmRSS:\s*(\d+)/)[1]) / 1024;
  return Number(execFileSync('ps', ['-o','rss=','-p',String(pid)])) / 1024;
}

// Exercise a complete Sync round trip without retaining any real user data.
async function sync(origin, { sessionToken, generation }) {
  const material = hkdfSync('sha256', Buffer.from(sessionToken, 'hex'), '',
    'identity.mozilla.com/picl/v1/sessionToken', 64);
  const auth = 'Bearer fxs_' + Buffer.from(material).subarray(0, 32).toString('hex');
  const oauth = await fetch(origin + '/v1/oauth/token', {
    method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'fxa-credentials', client_id: '5882386c6d801776',
      scope: 'https://identity.mozilla.com/apps/oldsync' })
  });
  if (!oauth.ok) throw Error('OAuth failed');
  const grant = await fetch(origin + '/1.0/sync/1.5', { headers: {
    authorization: 'Bearer ' + (await oauth.json()).access_token, 'x-keyid': generation + '-' + 'A'.repeat(22)
  }});
  if (!grant.ok) throw Error('Token exchange failed');
  const { id, key, api_endpoint } = await grant.json();
  const credentials = { id, key, algorithm: 'sha256' };
  const collection = api_endpoint + '/storage/bookmarks';
  const body = JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ id: String(i), payload: 'x'.repeat(1024) })));
  const header = (url, method, payload) => Hawk.client.header(url, method,
    { credentials, payload, contentType: 'application/json' }).header;
  const write = await fetch(collection, { method: 'POST', body, headers: {
    'content-type': 'application/json', authorization: header(collection, 'POST', body)
  }});
  if (!write.ok || (await write.json()).success.length !== 100) throw Error('Sync upload failed');
  const url = collection + '?full=1';
  const read = await fetch(url, { headers: { authorization: header(url, 'GET') } });
  if (!read.ok || (await read.json()).length !== 100) throw Error('Sync download failed');
}

async function sample(command, args) {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const dir = mkdtempSync(join(tmpdir(), 'foxescape-bench-'));
  const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), PUBLIC_URL: origin,
    SYNC_TOKEN_BASE: origin, DATABASE_URL: 'sqlite:' + join(dir, 'bench.sqlite'), SYNC_STORAGE: 'db' };
  try {
    const setupCode = args.length ? undefined : execFileSync(command, ['setup'], { env, windowsHide: true, encoding: 'utf8' }).trim();
    return await measure(command, args, env, origin, setupCode);
  } finally {
    rmSync(dir, { force: true, recursive: true, maxRetries: 3 });
  }
}

async function measure(command, args, env, origin, setupCode) {
  const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'], env });
  const exit = once(child, 'exit');
  try {
    const ready = await Promise.race([once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) }), exit.then(() => null)]);
    if (!ready || !(await fetch(origin + '/healthz')).ok) throw Error('Startup failed');
    await wait(350);
    const idle = resident(child.pid);
    const response = await fetch(origin + '/api/signup', { method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ setupCode, email: 'bench@example.invalid', authPW: '0'.repeat(64) }) });
    if (!response.ok) throw Error('Signup failed');
    const account = await response.json();
    await wait(350);
    const afterSignup = resident(child.pid);
    await sync(origin, account);
    await wait(350);
    return { idle, afterSignup, afterSync: resident(child.pid) };
  } finally {
    child.kill();
    await exit;
  }
}

const [command = process.platform === 'win32' ? 'dist/foxescape.exe' : 'dist/foxescape', ...args] = process.argv.slice(2);
const samples = [];
for (let i = 0; i < 5; i++) samples.push(await sample(command, args));
console.log(process.platform, process.arch, command, 'temporary SQLite file, working set / RSS in MiB');
for (const key of ['idle', 'afterSignup', 'afterSync']) {
  const sorted = samples.map(row => row[key]).sort((a,b) => a-b);
  console.log(key, 'median', sorted[2].toFixed(1), 'samples', sorted.map(n => n.toFixed(1)).join(' '));
}
