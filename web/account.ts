import { language, setText, t, UIError } from './i18n.ts';
import { resumeAccount, setSignedOut } from './firefox.ts';
import { derive } from './keys.ts';
import { date, displayDevices, el, input, message, run, webRequest, type Device } from './panel.ts';

type Account = { email: string; created: number; admin: boolean; records: number; bytes: number; devices: Device[] };
const request = webRequest(showLogin, resumeAccount);

function showLogin() {
  el('sync').hidden = false;
  el('dashboard').hidden = el('logout').hidden = el('admin').hidden = true;
  el('devices').replaceChildren();
  el('identity').textContent = '';
  for (const id of ['created', 'count', 'records', 'usage']) setText(el(id), () => '');
  input('password').value = '';
  el('auth').hidden = false;
}

function size(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return bytes.toLocaleString(language, { maximumFractionDigits: 1 }) + ' ' + units[i];
}

function render(data: Account) {
  el('sync').hidden = true;
  el('auth').hidden = true;
  el('dashboard').hidden = el('logout').hidden = false;
  el('admin').hidden = !data.admin;
  el('identity').textContent = data.email;
  setText(el('created'), () => t('joined', date(data.created)));
  setText(el('count'), () => data.devices.length.toLocaleString(language));
  setText(el('records'), () => data.records.toLocaleString(language));
  setText(el('usage'), () => size(data.bytes));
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
    await refresh();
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
    return showLogin();
  }
  if (!response.ok) throw new UIError('accountFailed');
  render(await response.json());
});
