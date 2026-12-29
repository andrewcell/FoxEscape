import { language, setText, t, UIError } from './i18n.ts';
import { date, displayDevices, el, input, item, message, run, webRequest, type Device } from './panel.ts';
import { derive } from './keys.ts';

type Account = { email: string; uid: string; created: number; admin: boolean; sessions: number };
type Overview = { accounts: Account[]; invitations: { email: string; expires: number }[] };
let setup = false;
const request = webRequest(() => showLogin(false));

function hideCode() {
  el('issued').hidden = true;
  el('recipient').textContent = el('code').textContent = '';
}
function showLogin(first: boolean) {
  closeDevices();
  setup = first;
  hideCode();
  el('dashboard').hidden = el('logout').hidden = true;
  for (const id of ['accounts','invitations','identity']) el(id).replaceChildren();
  for (const id of ['users','sessions','pending']) setText(el(id), () => '');
  input('address').value = input('password').value = input('confirm').value = '';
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

async function issue(email: string) {
  const result = await request<{ email: string; code: string }>('admin/invite', { email });
  el('recipient').textContent = result.email;
  el('code').textContent = result.code;
  el('issued').hidden = false;
  input('address').value = '';
  el('issued').scrollIntoView({ block: 'nearest' });
  await refresh();
}

function render({ accounts, invitations }: Overview) {
  closeDevices();
  el('auth').hidden = true;
  el('dashboard').hidden = el('logout').hidden = false;
  el('identity').textContent = accounts.find(a => a.admin)?.email ?? '';
  setText(el('users'), () => accounts.length.toLocaleString(language));
  const count = accounts.reduce((sum, a) => sum + a.sessions, 0);
  setText(el('sessions'), () => count.toLocaleString(language));
  setText(el('pending'), () => invitations.length.toLocaleString(language));
  const pending = el('invitations');
  pending.replaceChildren();
  if (!invitations.length) setText(pending.appendChild(document.createElement('p')), 'noPending');
  for (const { email, expires } of invitations) {
    const button = item(pending, email, () => t('expires', date(expires)));
    button('reissue', async () => {
      if (confirm(t('confirmReissue', email))) await issue(email);
    });
    button('cancelInvite', async () => {
      if (!confirm(t('confirmCancel', email))) return;
      await request('admin/cancel', { email });
      if (el('recipient').textContent === email) hideCode();
      await refresh();
      message('inviteCancelled');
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
el('issue').onsubmit = event => {
  event.preventDefault();
  run(() => issue(input('address').value));
};
el('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(el('code').textContent!);
    message('inviteCopied');
  } catch { message('manualCopy', true); }
};
el('hide').onclick = hideCode;
el('refresh').onclick = () => run(async () => { hideCode(); await refresh(); });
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
