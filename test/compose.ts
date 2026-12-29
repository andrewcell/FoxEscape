// Render both proxy configurations without a Docker engine.
import { execFileSync } from 'node:child_process';
import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const standalone = process.env.COMPOSE_BIN;
const args = [...(standalone ? [] : ['compose']), '-f', 'docker-compose.yml',
  '--env-file', '.env.compose.example', 'config', '--format', 'json'];
for (const accountDB of ['', 'mysql://foxescape:test@db:3306/foxescape', 'postgresql://foxescape:test@db:5432/foxescape']) {
  const result = execFileSync(standalone || 'docker', args, {
    encoding: 'utf8', windowsHide: true,
    env: { ...process.env, COMPOSE_PROFILES: accountDB ? '' : 'https', FOXESCAPE_VOLUME: accountDB ? 'existing-data' : '',
      FOXESCAPE_VOLUME_EXTERNAL: accountDB ? 'true' : 'false', SYNC_STORAGE: accountDB ? 's3' : 'filesystem', S3_BUCKET: 'test-bucket', PUBLIC_URL: 'https://accounts.example.com', DATABASE_URL: accountDB }
  });
  const { services, volumes } = JSON.parse(result);
  if (!accountDB) {
    assert.deepEqual(Object.keys(services).sort(), ['caddy', 'foxescape']);
    assert.deepEqual(services.caddy.ports.map((port: { target: number }) => port.target), [80, 443]);
    assert.deepEqual(services.caddy.command, ['caddy', 'reverse-proxy', '--from', 'https://accounts.example.com',
      '--to', 'http://foxescape:3030']);
  } else assert.deepEqual(Object.keys(services), ['foxescape']);
  const { foxescape } = services;
  assert.ok(existsSync(join(foxescape.build.context, foxescape.build.dockerfile)));
  assert.deepEqual(foxescape.healthcheck.test, ['CMD', 'foxescape', 'healthcheck']);
  assert.ok(!foxescape.ports?.length);
  assert.deepEqual(foxescape.expose, ['3030']);
  assert.equal(foxescape.volumes[0].source, 'foxescape-data');
  if (accountDB) {
    assert.equal(volumes['foxescape-data'].name, 'existing-data');
    assert.equal(volumes['foxescape-data'].external, true);
  } else assert.match(volumes['foxescape-data'].name, /_foxescape-data$/);
  assert.equal(foxescape.volumes[0].target, '/app/data');
  assert.equal(foxescape.environment.SYNC_STORAGE, accountDB ? 's3' : 'filesystem');
  assert.equal(foxescape.environment.SYNC_STORAGE_PATH, '/app/data/objects');
  assert.equal(foxescape.environment.S3_BUCKET, 'test-bucket');
  assert.equal(foxescape.environment.PUBLIC_URL, 'https://accounts.example.com');
  assert.equal(foxescape.environment.SYNC_TOKEN_BASE, undefined);
  assert.equal(foxescape.environment.DATABASE_URL, accountDB || 'sqlite:/app/data/foxescape.sqlite');
  console.log('PASS Compose with', accountDB.split(':')[0] || 'sqlite + HTTPS');
}
