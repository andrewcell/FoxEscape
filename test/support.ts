// Drive the shipped Go binary. Drizzle is only used for independent fixture setup and assertions.
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer, request } from 'node:http';
import { promisify } from 'node:util';
import { createHash, hkdfSync, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { EntityManager } from './repository.ts';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { MySql2Database } from 'drizzle-orm/mysql2';

type Work<T> = (em: EntityManager) => Promise<T>;

async function connect(url: string) {
  if (url.startsWith('sqlite:')) {
    let path = url.slice(7);
    if (!path) throw new Error('Missing SQLite path');
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const { drizzle } = await import('drizzle-orm/better-sqlite3');
    const db = drizzle(path);
    const client = db.$client;
    client.pragma('foreign_keys = ON');
    client.pragma('busy_timeout = 5000');
    client.pragma('journal_mode = WAL');
    const em = new EntityManager('sqlite', async q => db.all(q), async q => db.run(q).changes);
    // better-sqlite3's transaction callback is synchronous. Keep the connection
    // exclusive until the entire asynchronous request commits or rolls back.
    let tail: Promise<unknown> = Promise.resolve();
    function use<T>(fn: Work<T>): Promise<T> {
      const pending = tail.then(() => fn(em));
      tail = pending.catch(() => {});
      return pending;
    }
    return {
      dialect: em.dialect, use,
      transaction: <T>(fn: Work<T>) => use(async tx => {
        client.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(tx);
          client.exec('COMMIT');
          return result;
        } catch (error) {
          if (client.inTransaction) client.exec('ROLLBACK');
          throw error;
        }
      }),
      close: () => use(async () => client.close())
    };
  }
  if (/^postgres(ql)?:\/\//.test(url)) {
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const db = drizzle({ connection: { connectionString: url, max: 8 } });
    const manager = (conn: NodePgDatabase) => new EntityManager('postgres',
      async q => (await conn.execute(q)).rows, async q => (await conn.execute(q)).rowCount ?? 0);
    const em = manager(db);
    return {
      dialect: em.dialect, use: <T>(fn: Work<T>) => fn(em),
      transaction: <T>(fn: Work<T>) => db.transaction(tx => fn(manager(tx))),
      close: () => db.$client.end()
    };
  }
  if (url.startsWith('mysql://')) {
    const { drizzle } = await import('drizzle-orm/mysql2');
    const { createPool } = await import('mysql2/promise');
    const client = createPool({ uri: url, connectionLimit: 8, charset: 'utf8mb4' });
    const db = drizzle(client);
    const manager = (conn: MySql2Database) => new EntityManager('mysql',
      async q => {
        const [rows] = await conn.execute(q);
        if (!Array.isArray(rows)) throw new Error('Expected query rows');
        return rows;
      },
      async q => (await conn.execute(q))[0].affectedRows ?? 0);
    const em = manager(db);
    return {
      dialect: em.dialect, use: <T>(fn: Work<T>) => fn(em),
      transaction: <T>(fn: Work<T>) => db.transaction(tx => fn(manager(tx))),
      close: () => client.end()
    };
  }
  throw new Error('Expected sqlite:, postgresql:// or mysql:// for DATABASE_URL');
}

export const random = (n = 32) => randomBytes(n).toString('hex');
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const CLIENT = '5882386c6d801776';
export const SYNC = 'https://identity.mozilla.com/apps/oldsync';

export function credentials(token: string) {
  const bytes = Buffer.from(hkdfSync('sha256', Buffer.from(token, 'hex'), '',
    'identity.mozilla.com/picl/v1/sessionToken', 64));
  return { id: bytes.subarray(0, 32).toString('hex'), key: bytes.subarray(32), algorithm: 'sha256' as const };
}

const binary = resolve(process.platform === 'win32' ? 'dist/foxescape.exe' : 'dist/foxescape');
type Storage = Record<string, string>;
export type Database = Awaited<ReturnType<typeof openDB>>;
export async function openDB(url: string, storage?: Storage) {
  const folder = url === 'sqlite::memory:' ? await mkdtemp(join(tmpdir(), 'foxescape-db-')) : undefined;
  if (folder) url = 'sqlite:' + join(folder, 'test.sqlite');
  const env = { ...process.env, DATABASE_URL: url, HOST: '127.0.0.1', PORT: '0', SYNC_STORAGE: 'db', ...storage };
  const cli = async (...args: string[]) => (await promisify(execFile)(binary, args, { env, windowsHide: true })).stdout.trim();
  await cli('migrate');
  const db = await connect(url);
  let stop: (() => Promise<void>) | undefined;
  let running: Promise<string> | undefined;
  let origin: string;
  function start(root = 'https://accounts.example.invalid', base = root) {
    if (running) return running;
    origin = root;
    const child = spawn(binary, [], { env: { ...env, PUBLIC_URL: root, SYNC_TOKEN_BASE: base },
      windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
    const exit = once(child, 'exit');
    stop = async () => { child.kill(); await exit; };
    running = Promise.race([once(child.stdout, 'data'), exit.then(() => [])]).then(([line]) => {
      const port = String(line).match(/^FoxEscape (\d+) /)?.[1];
      if (!port) throw Error('Go server failed to start');
      return 'http://127.0.0.1:' + port;
    });
    return running;
  }
  return { ...db, cli, start, get origin() { return origin; }, async close() {
    await stop?.();
    await db.close();
    if (folder) await rm(folder, { force: true, recursive: true, maxRetries: 3 });
  }};
}

export function createApp(db: Database, root: string, base = root) {
  const ready = db.start(root, base);
  return createServer(async (req, res) => {
    const upstream = request((await ready) + req.url, { method: req.method, headers: req.headers }, reply => {
      res.writeHead(reply.statusCode!, reply.headers);
      reply.pipe(res);
    });
    upstream.on('error', () => res.writeHead(502).end());
    req.pipe(upstream);
  });
}

type Credentials = { email: string; authPW: string; setupCode?: string; deviceName?: string };
type Session = { uid: string, sessionToken: string, generation: number, email: string };
export const prune = (db: Database) => db.cli('prune');
export async function needsSetup(db: Database) {
  return (await (await fetch(await db.start() + '/api/setup')).json()).needsSetup;
}
// Accounts after the first are approved from the CLI, then signed in.
export async function login(db: Database, input: Credentials, signup: boolean): Promise<Session> {
  const res = await fetch((await db.start()) + (signup ? '/api/signup' : '/api/login'), {
    method: 'POST', body: JSON.stringify(input), headers: { origin: db.origin, 'Content-Type': 'application/json' }
  });
  if (!res.ok) throw new Error('Fixture login failed ' + res.status);
  if (res.status === 202) {
    await db.cli('approve', input.email);
    return login(db, input, false);
  }
  return await res.json() as Session;
}
