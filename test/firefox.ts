import { sql } from 'drizzle-orm';
// All Firefox files used here belong to disposable test profiles created below.
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApp, openDB, random } from './support.ts';
import { Records, Sessions } from './entities.ts';

const directory = mkdtempSync(join(tmpdir(), 'foxescape-sync-'));
const firstProfile = mkdtempSync(join(directory, 'first-'));
const databaseURL = 'sqlite:' + join(directory, 'test.sqlite');
let db = await openDB(databaseURL);
const pass = random(16);
const setupCode = await db.cli('setup');
const bookmark = 'https://example.invalid/' + random(12);
let uploading = true;
const fixture = '/fixture-' + random(16);
let success = false;
let bookmarkSeen = false;
let qrSeen = false;
let resumed = 0;
let restarting = false;
let syncReady = false;
let discovered = false;
const proxy = createServer(async (req, res) => {
  const path = new URL(req.url!, root).pathname;
  res.on('finish', () => console.log(req.method, path === fixture ? '/fixture' : path, res.statusCode));
  if (path === '/connect.js') {
    const script = readFileSync(new URL('../dist/connect.js', import.meta.url), 'utf8');
    res.setHeader('Content-Type', 'text/javascript');
    res.end(script + `
      if (document.documentElement.lang === 'ko' && document.querySelector('canvas').width > 100 && !document.querySelector('form') &&
          document.getElementById('link').value === location.origin + '/connect') {
        location.assign(document.getElementById('link').value + '#${fixture}');
      }
    `);
  } else if (path === '/account.js' || path === '/admin.js') {
    const script = readFileSync(new URL('../dist' + path, import.meta.url), 'utf8');
    res.setHeader('Content-Type', 'text/javascript');
    res.end(script + `
      if (location.hash === '#${fixture}' || location.hash === '#${fixture}-logout' || (${restarting} && location.pathname === '/settings')) (async () => {
        const el = id => document.getElementById(id);
        const select = (id, value) => {
          el(id).value = value;
          el(id).dispatchEvent(new Event('change'));
        };
        const wait = async (check, step) => {
          for (let i = 0; i < 120; i++) {
            if (check() && !el('logout').disabled) return;
            await new Promise(r => setTimeout(r, 100));
          }
          throw Error(step);
        };
        const admin = location.pathname === '/admin';
        if (location.pathname === '/settings' || (${restarting} && location.pathname === '/')) {
          await wait(() => !el('dashboard').hidden, 'automatic Firefox sign-in');
          if (el('admin').hidden) throw Error('missing account management link');
          if (${uploading && !restarting} && !(await fetch('/api/admin/overview')).ok) throw Error('administrator sign-in after signup');
          if (document.documentElement.lang !== 'ko') throw Error('remembered language');
          if (el('devices').querySelector('.tag')?.textContent !== '이 기기') throw Error('linked device badge');
          document.querySelector('a.primary').click();
          return;
        }
        if (location.hash === '#${fixture}-logout') {
          await wait(() => !el('dashboard').hidden, 'account after administrator logout');
          if ((await fetch('/api/admin/overview')).status !== 401) throw Error('administrator logout');
          el('logout').click();
          await wait(() => !el('auth').hidden, 'account logout');
          if (!el('admin').hidden || el('collections').childElementCount || el('web-expires').textContent) throw Error('stale details');
          await fetch('${fixture}', {method:'POST', body:'panels-ok'});
          return;
        }
        if (!admin) {
          await wait(() => !el('auth').hidden, 'login page');
          if (el('sync').pathname !== '/connect' || document.querySelector('#signup')) throw Error('account home navigation');
          if (!el('admin').hidden) throw Error('signed-out account management link');
          el('email').value = 'fixture@example.invalid';
          el('password').value = '${pass}';
          el('login').requestSubmit();
        }
        await wait(() => getComputedStyle(document.querySelector('nav')).display === 'flex', 'panel stylesheet');
        await wait(() => !el('dashboard').hidden, admin ? 'administrator dashboard without another password' : 'dashboard');
        if (admin) {
          if (document.documentElement.lang !== 'en') throw Error('dashboard language');
          if (document.documentElement.dataset.theme !== 'flat' || el('theme').value !== 'flat') throw Error('saved theme');
          const row = () => el('requests').querySelector('.row');
          const applied = await fetch('/api/signup', {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({email:'applicant@example.invalid', authPW:'a'.repeat(64)})});
          if (applied.status !== 202) throw Error('signup request');
          el('refresh').click();
          await wait(row, 'pending request');
          el('address').value = 'added@example.invalid';
          select('theme', 'glass');
          select('language', 'ko');
          if (document.documentElement.dataset.theme !== 'glass') throw Error('glass theme');
          if (el('address').value !== 'added@example.invalid' || row().querySelector('.secondary').textContent !== '승인') throw Error('localized request');
          window.confirm = () => true;
          row().querySelector('.secondary').click();
          await wait(() => !row() && el('users').textContent === '2', 'approve request');
          el('new-password').value = el('new-confirm').value = '${pass}';
          el('create').requestSubmit();
          await wait(() => el('users').textContent === '3' && !el('address').value && !el('new-password').value, 'add account');
          el('accounts').querySelector('.secondary').click();
        }
        const rows = () => [...el('devices').querySelectorAll('.row')];
        await wait(() => rows().length === 2, 'device list');
        if (admin) {
          const target = rows().find(r => r.textContent.includes('Renamed PC'));
          window.confirm = () => true;
          target.querySelector('.danger').click();
          await wait(() => rows().length === 1 && el('sessions').textContent === '1', 'disconnect');
        } else {
          const target = rows().find(r => r.textContent.includes('Second PC'));
          if (el('devices').querySelector('.tag')) throw Error('unexpected device badge on password login');
          select('language', 'ko');
          if (!el('collections').textContent.includes('북마크')) throw Error('Korean collection label');
          const home = el('refresh').parentElement;
          const shown = node => node.getClientRects().length > 0;
          select('theme', 'gingerbread');
          await wait(() => el('options').contains(el('logout')), 'options menu');
          if (!shown(target) || shown(el('stats')) || shown(target.querySelector('.actions'))) throw Error('device tab');
          el('tabs').querySelector('[data-view="usage"]').click();
          if (shown(target) || !shown(el('stats'))) throw Error('usage tab');
          el('tabs').querySelector('[data-view="devices"]').click();
          el('menu-button').click();
          if (!shown(el('refresh'))) throw Error('open options menu');
          el('options').hidePopover();
          target.querySelector('.open').click();
          if (!el('device-menu').open || el('device-title').textContent !== 'Second PC') throw Error('device dialog');
          el('device-body').querySelector('.secondary').click();
          const form = target.nextElementSibling;
          await wait(() => !form.hidden && document.activeElement === form.querySelector('input'), 'rename form');
          if (el('device-menu').open || !target.querySelector('.actions')) throw Error('restored device row');
          select('theme', 'australis');
          await wait(() => el('tabs').closest('nav'), 'tabs in the toolbar');
          if (!shown(target.querySelector('.actions')) || shown(el('stats'))) throw Error('Australis device tab');
          el('tabs').querySelector('[data-view="usage"]').click();
          if (shown(target) || !shown(el('stats'))) throw Error('Australis usage tab');
          el('menu-button').click();
          if (!shown(el('logout'))) throw Error('Australis menu panel');
          el('options').hidePopover();
          select('theme', 'cheetah');
          await wait(() => el('tabs').parentElement === el('dashboard'), 'icon toolbar');
          if (!shown(el('stats')) || shown(target)) throw Error('kept view');
          el('tabs').querySelector('[data-view="devices"]').click();
          el('menu-button').click();
          if (!shown(target) || !shown(el('logout'))) throw Error('Cheetah menu bar');
          el('options').hidePopover();
          form.querySelector('input').value = 'Renamed PC';
          select('theme', 'flat');
          select('language', 'en');
          if (document.documentElement.dataset.theme !== 'flat') throw Error('flat theme');
          if (!el('collections').textContent.includes('Bookmarks') || !el('collections').querySelector('progress') ||
              !el('web-expires').textContent || !target.textContent.includes('Sync session expires')) throw Error('localized account details');
          if (form.querySelector('input').value !== 'Renamed PC' ||
              target.querySelector('.danger').textContent !== 'Disconnect' ||
              !target.querySelector('.meta').textContent.includes('Last active')) throw Error('localized device actions');
          form.requestSubmit();
          await wait(() => el('devices').textContent.includes('Renamed PC'), 'rename');
          if (el('refresh').parentElement !== home || el('tabs').parentElement !== el('dashboard') || el('options').childElementCount || !shown(el('stats'))) throw Error('restored layout');
          if (el('admin').hidden || el('admin').textContent !== 'Manage accounts') throw Error('account management link');
          el('admin').hash = '${fixture}';
          el('admin').click();
          return;
        }
        el('logout').click();
        await wait(() => !el('auth').hidden, 'logout');
        location.assign('/settings/clients#${fixture}-logout');
      })().catch(e => fetch('${fixture}', {method:'POST', body:'UI failed: ' + e.message}));
    `);
  } else if (path === '/client.js') {
    const script = readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8');
    res.setHeader('Content-Type', 'text/javascript');
    res.setHeader('Cache-Control', 'no-store');
    res.end(script + `
      if (location.pathname === '/connect' && location.hash === '#${fixture}') {
        const guide = document.getElementById('guide');
        const ok = !guide.hidden && !document.querySelector('form') && document.getElementById('signup').hidden;
        fetch('${fixture}', {method:'POST', body:ok ? 'qr-ok' : 'UI failed: unexpected Sync login on setup link'});
      } else if (location.hash === '#${fixture}') {
        const input = id => document.getElementById(id);
        input('language').value = 'ko';
        input('language').dispatchEvent(new Event('change'));
        input('email').value='fixture@example.invalid';
        input('password').value=input('confirm').value='${pass}';
        if (location.pathname === '/signup') input('setup-code').value='${setupCode}';
        if (location.pathname === '/' && !${uploading}) input('device-name').value='Second PC';
        const timer = setInterval(() => {
          if (document.body.dataset.connected === 'true') {
            clearInterval(timer);
            location.assign('/settings#${fixture}');
          }
        }, 150);
        new MutationObserver(() => fetch('${fixture}', {method:'POST', body:document.querySelector('output').textContent}))
          .observe(document.querySelector('output'), {childList:true});
        addEventListener('WebChannelMessageToContent', e => fetch('${fixture}', {method:'POST',
          body: String(e.detail.message.command || e.detail.message.error)}));
        setTimeout(() => {
          const form = document.querySelector('form');
          if (${uploading && !restarting} && location.pathname === '/') {
            const signup = input('signup');
            if (signup.hidden || signup.pathname !== '/signup' || new URL(signup.href).searchParams.has('client_id')) {
              fetch('${fixture}', {method:'POST', body:'UI failed: signup link'});
              return;
            }
            signup.hash = '${fixture}';
            signup.click();
            return;
          }
          if (document.querySelector('a[href="/admin"]:not([hidden])')) {
            fetch('${fixture}', {method:'POST', body:'UI failed: public administration link'});
            return;
          }
          if (form.hidden || (location.pathname === '/signin' && document.querySelector('h1').textContent !== '동기화 키 복구')) {
            fetch('${fixture}', {method:'POST', body:'UI failed: expected visible login form'});
            return;
          }
          form.requestSubmit();
        }, 4500);
      }`);
  } else if (path === fixture) {
    for await (const chunk of req) {
      if (chunk.toString() === 'panels-ok') success = true;
      if (chunk.toString() === 'qr-ok') {
        qrSeen = true;
        success = bookmarkSeen;
      }
      console.log('Browser:', chunk.toString().slice(0, 120));
    }
    res.end();
  } else {
    // Require the browser's native session even if a valid web cookie survived.
    if ((restarting || !uploading) && (path === '/settings' || req.url === '/')) await db.use(em => em.run(sql`delete from account_sessions`));
    res.on('finish', () => {
      if (path === '/.well-known/fxa-client-configuration' && res.statusCode === 200) discovered = true;
      if (restarting && path.endsWith('/info/collections') && res.statusCode === 200) syncReady = true;
      if (path === '/api/account/firefox' && res.statusCode === 200) resumed++;
      if (path.endsWith('/storage/bookmarks') && res.statusCode === 200 &&
          req.method === (uploading ? 'POST' : 'GET')) {
        bookmarkSeen = true;
        success = qrSeen;
      }
    });
    app.emit('request', req, res);
  }
});
proxy.listen(0, '127.0.0.1');
await once(proxy, 'listening');
const address = proxy.address();
if (!address || typeof address === 'string') throw new Error('Missing test address');
const root = 'http://127.0.0.1:' + address.port;
let app = createApp(db, root);
const prefs = {
  'identity.fxaccounts.autoconfig.uri': root, 'identity.fxaccounts.allowHttp': true,
  'services.sync.scheduler.fxa.singleDeviceInterval': 5, 'services.sync.scheduler.activeInterval': 5,
  'browser.sessionstore.resume_from_crash': false,
  'browser.shell.checkDefaultBrowser': false, 'browser.aboutwelcome.enabled': false,
  'browser.startup.homepage_override.mstone': 'ignore', 'browser.startup.firstrunSkipsHomepage': false,
  'datareporting.policy.dataSubmissionEnabled': false, 'dom.push.enabled': false,
  'network.proxy.type': 1, 'network.proxy.http': '127.0.0.1', 'network.proxy.http_port': 1,
  'network.proxy.ssl': '127.0.0.1', 'network.proxy.ssl_port': 1, 'network.proxy.no_proxies_on': '127.0.0.1'
};
async function runProfile(step: 'signup' | 'home' | 'recover' | 'sync' | 'account') {
  const sync = '?service=sync&context=oauth_webchannel_v1&client_id=5882386c6d801776&entrypoint=preferences';
  const path = step === 'home' || step === 'account' ? '/' : (step === 'recover' ? '/signin' : '/') + sync;
  restarting = step === 'home' || step === 'recover';
  const profile = uploading ? firstProfile : mkdtempSync(join(directory, 'profile-'));
  const initial = step === 'signup';
  const previousResumes = resumed;
  const ready = () => restarting ? qrSeen && syncReady && resumed > previousResumes : success;
  success = bookmarkSeen = qrSeen = syncReady = false;
  writeFileSync(join(profile, 'user.js'), Object.entries({ ...prefs, 'browser.places.importBookmarksHTML': initial })
    .map(([k,v]) => 'user_pref(' + JSON.stringify(k) + ', ' + JSON.stringify(v) + ');').join('\n'));
  if (initial) writeFileSync(join(profile, 'bookmarks.html'),
    '<!DOCTYPE NETSCAPE-Bookmark-file-1><TITLE>Bookmarks</TITLE><H1>Bookmarks</H1><DL><p><DT><A HREF="' + bookmark + '">FoxEscape trial</A></DL>');
  const firefox = process.env.FIREFOX_BIN || (process.platform === 'win32'
    ? 'C:\\Program Files\\Mozilla Firefox\\firefox.exe' : 'firefox');
  // Fresh profiles discover the service from Sync settings. On restart use only persisted endpoints.
  const setup = initial || step === 'sync' ? ['-url', 'about:preferences#sync'] : [];
  const child = spawn(firefox, ['-headless', '-no-remote', '-profile', profile, ...setup, '-url', root + path + '#' + fixture],
    { windowsHide: true, stdio: 'ignore' });
  try {
    await once(child, 'spawn');
    for (let i = 0; i < 160 && !ready() && child.exitCode === null; i++) await sleep(250);
    if (!ready()) throw new Error('Firefox test did not finish at ' + step);
    if (initial || step === 'sync' || step === 'recover') await sleep(4200);
  } finally {
    if (child.pid && child.exitCode === null) {
      const done = once(child, 'exit');
      child.kill();
      await done;
    }
  }
  if (initial || step === 'sync') {
    const places = new DatabaseSync(join(profile, 'places.sqlite'), { readOnly: true });
    try {
      const saved = places.prepare('SELECT 1 FROM moz_bookmarks b JOIN moz_places p ON p.id=b.fk WHERE p.url=?').get(bookmark);
      if (!saved) throw new Error(uploading ? 'Fixture bookmark missing' : 'Bookmark did not sync');
    } finally { places.close(); }
  }
}
try {
  await runProfile('signup');
  if (!discovered) throw new Error('Missing Firefox account server discovery');
  const [first] = await db.use(em => em.find(Sessions));
  const saved = await db.use(em => em.findBy(Records, { bucket: 'bookmarks' }));
  if (!saved.length || saved.some(r => r.payload.includes(bookmark) || !JSON.parse(r.payload).ciphertext)) {
    throw new Error('Expected encrypted bookmark records in storage');
  }
  await db.close();
  db = await openDB(databaseURL);
  app = createApp(db, root);
  // The bare root must restore My account without submitting a login form.
  await runProfile('home');
  const restored = await db.use(em => em.find(Sessions));
  if (!first?.device || restored.length !== 1 || restored[0].sid !== first.sid || restored[0].device !== first.device) {
    throw new Error('Expected the original Firefox session and device after restart');
  }
  console.log('Firefox restored the original session and accessed Sync after restart.');
  // Simulate missing local keys with the server session still intact. Never read login contents.
  for (const file of ['logins.json', 'logins-backup.json']) {
    const source = join(firstProfile, file);
    if (existsSync(source)) renameSync(source, join(directory, file));
  }
  await runProfile('recover');
  await runProfile('home');
  console.log('Firefox recovered a missing Sync key and synced again after restart.');
  uploading = false;
  await runProfile('sync');
  if (resumed < 6) throw new Error('Expected automatic account login and Firefox session recovery');
  const devices = await db.use(em => em.find(Sessions));
  if (devices.length !== 2 || !devices.every(d => d.device) || !devices.some(d => d.label === 'Second PC')) {
    throw new Error('Expected two registered devices including the named second PC');
  }
  console.log('Firefox transferred the test bookmark between two fresh profiles.');
  await runProfile('account');
  const remaining = await db.use(em => em.find(Sessions));
  if (remaining.length !== 1 || remaining[0].device !== devices.find(d => d.label !== 'Second PC')?.device) {
    throw new Error('Expected only the first device to remain');
  }
  console.log('Account and admin dashboards renamed and disconnected the second device.');
  // Simulate losing every client. The next profile has no local credentials,
  // cookies, bookmarks or connection to any of the previous profiles.
  await db.transaction(async em => {
    await em.delete(Sessions, { uid: first.uid });
    if (await em.existsBy(Sessions)) throw new Error('Expected no remaining devices');
    if (!await em.existsBy(Records, { bucket: 'bookmarks' })) throw new Error('Lost stored bookmarks');
  });
  await db.close();
  db = await openDB(databaseURL);
  app = createApp(db, root);
  await runProfile('sync');
  const recovered = await db.use(em => em.find(Sessions));
  if (recovered.length !== 1 || recovered[0].uid !== first.uid || !recovered[0].device ||
      devices.some(d => d.device === recovered[0].device)) throw new Error('Expected a new device on the original account');
  console.log('A fresh Firefox profile recovered the bookmark after every device was revoked.');
} finally {
  proxy.close();
  proxy.closeAllConnections();
  await db.close();
  rmSync(directory, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 });
}
