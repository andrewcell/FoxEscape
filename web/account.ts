import { language, setText, t, UIError, type Key } from './i18n.ts';
import { resumeAccount, setSignedOut, signInAdmin } from './firefox.ts';
import { initGingerbread } from './gingerbread.ts';
import { derive } from './keys.ts';
import { date, displayDevices, el, input, message, run, webRequest, type Device } from './panel.ts';

type Collection = { name: string; records: number; bytes: number; latest: number };
type Account = {
  email: string; created: number; admin: boolean; webExpires: number; devices: Device[];
  records: number; bytes: number; modified: number; collections: Collection[];
};
const collectionNames = new Map<string, Key>([
  ['bookmarks', 'bookmarks'], ['history', 'history'], ['tabs', 'tabs'], ['passwords', 'passwords'],
  ['prefs', 'prefs'], ['forms', 'forms'], ['addons', 'addons'], ['extension-storage', 'extensionStorage'],
  ['addresses', 'addresses'], ['creditcards', 'creditcards'], ['clients', 'clients'], ['meta', 'meta'], ['crypto', 'crypto']
]);
const request = webRequest(showLogin, resumeAccount);

initGingerbread();

function showLogin() {
  el('sync').hidden = false;
  el('dashboard').hidden = el('logout').hidden = el('admin').hidden = true;
  el('devices').replaceChildren();
  el('collections').replaceChildren();
  el('identity').textContent = '';
  for (const id of ['role', 'created', 'modified', 'web-expires', 'count', 'records', 'usage']) setText(el(id), () => '');
  input('password').value = '';
  el('auth').hidden = false;
}

function size(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return bytes.toLocaleString(language, { maximumFractionDigits: 1 }) + ' ' + units[i];
}

function displayCollections(collections: Collection[], total: number) {
  const list = el('collections');
  list.replaceChildren();
  el('no-collections').hidden = collections.length > 0;
  const template = el('collection-row') as HTMLTemplateElement;
  for (const entry of collections.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name))) {
    const row = document.importNode(template.content, true);
    const key = collectionNames.get(entry.name);
    setText(row.querySelector('b')!, () => key ? t(key) : entry.name);
    setText(row.querySelector('.latest')!, () => entry.latest ? t('latestRecord', date(entry.latest)) : t('noChanges'));
    setText(row.querySelector('.quantity')!, () => entry.records === 1 ? t('oneRecord') : t('recordCount', entry.records.toLocaleString(language)));
    setText(row.querySelector('strong')!, () => size(entry.bytes));
    const ratio = total ? entry.bytes / total : 0;
    row.querySelector('progress')!.value = ratio;
    setText(row.querySelector('.share')!, () => ratio.toLocaleString(language, { style: 'percent', maximumFractionDigits: 1 }));
    list.append(row);
  }
}

function render(data: Account) {
  el('sync').hidden = true;
  el('auth').hidden = true;
  el('dashboard').hidden = el('logout').hidden = false;
  el('admin').hidden = !data.admin;
  el('identity').textContent = data.email;
  setText(el('role'), data.admin ? 'adminTag' : 'memberTag');
  setText(el('created'), () => date(data.created));
  setText(el('modified'), () => data.modified ? date(data.modified) : t('noChanges'));
  setText(el('web-expires'), () => date(data.webExpires));
  setText(el('count'), () => data.devices.length.toLocaleString(language));
  setText(el('records'), () => data.records.toLocaleString(language));
  setText(el('usage'), () => size(data.bytes));
  displayCollections(data.collections, data.bytes);
  displayDevices(data.devices, async (op, id, name) => {
    await request('account/devices/' + op, { id, name });
    await refresh();
  });
}

async function refresh() {
  render(await request<Account>('account/overview'));
}

el('login').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const email = input('email').value.trim().toLowerCase();
    const { authPW } = await derive(input('password').value, email, location.origin);
    await request('account/login', { email, authPW });
    setSignedOut(false);
    input('password').value = '';
    const data = await request<Account>('account/overview');
    if (data.admin) await signInAdmin({ email, authPW });
    render(data);
  });
};
el('refresh').onclick = () => run(refresh);
el('logout').onclick = () => run(async () => {
  setSignedOut(true);
  await request('account/logout', {});
  showLogin();
  message('webSignedOut');
});

run(async () => {
  const response = await fetch('/api/account/overview', { redirect: 'error' });
  if (response.status === 401) {
    if (await resumeAccount()) return refresh();
    showLogin();
    const setup = await fetch('/api/setup', { redirect: 'error' });
    if (setup.ok) el('setup').hidden = !(await setup.json()).needsSetup;
    return;
  }
  if (!response.ok) throw new UIError('accountFailed');
  render(await response.json());
});
