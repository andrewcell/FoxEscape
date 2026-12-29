import { language, setText, t, UIError } from './i18n.ts';
import { date, displayDevices, el, input, item, message, run, webRequest, type Device } from './panel.ts';
import { derive } from './keys.ts';

type Account = { email: string; uid: string; created: number; admin: boolean; sessions: number };
type Overview = { accounts: Account[]; requests: { id: string; email: string; created: number; expires: number }[] };
let setup = false;
const request = webRequest(() => showLogin(false));

function clearNewAccount() {
  for (const id of ['address','new-password','new-confirm']) input(id).value = '';
}
function showLogin(first: boolean) {
  closeDevices();
  setup = first;
  el('dashboard').hidden = el('logout').hidden = true;
  for (const id of ['accounts','requests','identity']) el(id).replaceChildren();
  for (const id of ['users','sessions','pending']) setText(el(id), () => '');
  clearNewAccount();
  input('password').value = input('confirm').value = '';
  el('auth').hidden = false;
  setText(el('title'), first ? 'firstAdmin' : 'adminLogin');
  setText(el('description'), first ? 'adminSignupInfo' : 'adminLoginInfo');
  input('confirm').parentElement!.hidden = !first;
  input('confirm').required = first;
  input('setup-code').value = '';
  input('setup-code').parentElement!.hidden = !first;
  input('setup-code').required = first;
  input('password').autocomplete = first ? 'new-password' : 'current-password';
  setText(el('submit'), first ? 'createAdmin' : 'login');
}

function closeDevices() {
  el('device-panel').hidden = true;
  el('devices').replaceChildren();
  el('device-owner').textContent = '';
}
el('close-devices').onclick = closeDevices;

async function showDevices(a: Account) {
  const devices = await request<Device[]>('admin/devices', { uid: a.uid });
  el('device-owner').textContent = a.email;
  el('device-panel').hidden = false;
  displayDevices(devices, async (op, id, name) => {
    await request('admin/devices/' + op, { uid: a.uid, id, name });
    await refresh();
    await showDevices(a);
  });
  el('device-panel').scrollIntoView({ block: 'nearest' });
}

function render({ accounts, requests }: Overview) {
  closeDevices();
  el('auth').hidden = true;
  el('dashboard').hidden = el('logout').hidden = false;
  el('identity').textContent = accounts.find(a => a.admin)?.email ?? '';
  setText(el('users'), () => accounts.length.toLocaleString(language));
  const count = accounts.reduce((sum, a) => sum + a.sessions, 0);
  setText(el('sessions'), () => count.toLocaleString(language));
  setText(el('pending'), () => requests.length.toLocaleString(language));
  const pending = el('requests');
  pending.replaceChildren();
  if (!requests.length) setText(pending.appendChild(document.createElement('p')), 'noPending');
  for (const { id, email, created, expires } of requests) {
    const button = item(pending, email, () => t('requestedOn', date(created)) + ' · ' + t('expires', date(expires)));
    button('approve', async () => {
      if (!confirm(t('confirmApprove', email))) return;
      await request('admin/approve', { id });
      await refresh();
      message(() => t('approved', email));
    });
    button('reject', async () => {
      if (!confirm(t('confirmReject', email))) return;
      await request('admin/reject', { id });
      await refresh();
      message('rejected');
    }, true);
  }
  const list = el('accounts');
  list.replaceChildren();
  for (const a of accounts) {
    const button = item(list, a.email, () =>
      t('joined', date(a.created)) + ' · ' + t('sessionCount', a.sessions.toLocaleString(language)), a.admin);
    button('devices', () => showDevices(a));
    if (a.sessions) button('revoke', async () => {
      if (!confirm(t('confirmRevoke', a.email))) return;
      await request('admin/revoke', { uid: a.uid });
      await refresh();
      message('revoked');
    }, true);
  }
}

async function refresh() {
  render(await request<Overview>('admin/overview'));
}
el('login').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const email = input('email').value.trim().toLowerCase();
    const password = input('password').value;
    if (setup && password !== input('confirm').value) throw new UIError('passwordMismatch');
    const { authPW } = await derive(password, email, location.origin);
    const setupCode = setup ? input('setup-code').value.trim() : undefined;
    await request(setup ? 'admin/setup' : 'admin/login', { email, authPW, setupCode });
    input('setup-code').value = '';
    input('password').value = input('confirm').value = '';
    setup = false;
    await refresh();
  });
};
el('create').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const email = input('address').value.trim().toLowerCase();
    const password = input('new-password').value;
    if (password !== input('new-confirm').value) throw new UIError('passwordMismatch');
    // Derive the credential here so the server never sees the password.
    const { authPW } = await derive(password, email, location.origin);
    await request('admin/add', { email, authPW });
    clearNewAccount();
    await refresh();
    message(() => t('accountAdded', email));
  });
};
el('refresh').onclick = () => run(refresh);
el('logout').onclick = () => run(async () => {
  await request('admin/logout', {});
  showLogin(false);
  message('signedOut');
});

run(async () => {
  const { needsSetup } = await request<{ needsSetup: boolean }>('setup');
  if (needsSetup) return showLogin(true);
  const res = await fetch('/api/admin/overview', { redirect: 'error' });
  if (res.status === 401) return showLogin(false);
  if (!res.ok) throw new UIError('adminFailed');
  render(await res.json());
});
