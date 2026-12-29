import { ANDROID, mobileClient, mobileFlow } from '../mobile.ts';
import { errorLabel, initLanguage, setText, UIError } from './i18n.ts';
import { channel, desktopClient, notifyMobile, firefoxStatus, resumeAccount } from './firefox.ts';
import { derive, sessionHeader, syncScope } from './keys.ts';

type Flow = { client_id: string; state: string; code_challenge: string; code_challenge_method: string;
  keys_jwk: string; scope: string };
type Account = { uid: string; email: string; sessionToken: string; generation: number };

async function post<T>(url: string, body: object, authorization?: string): Promise<T> {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (authorization) headers.set('Authorization', authorization);
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'error' });
  if (!response.ok) {
    if (response.status === 429) throw new UIError('tryLater');
    if (response.status === 403) throw new UIError(firstSignup ? 'setupInvalid' : 'awaitingApproval');
    if (response.status === 401) throw new UIError('loginInvalid');
    throw new UIError('requestFailed', response.status);
  }
  return response.json();
}

initLanguage();
const form = document.querySelector('form')!;
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const status = document.querySelector('output')!;
const submit = form.querySelector('button')!;
const url = new URL(location.href);
const native = mobileFlow(url);
const signup = location.pathname === '/signup' || location.pathname === '/oauth/signup';
const guide = location.pathname === '/connect';
const title = document.querySelector('h1')!;
const info = document.querySelector('p')!;
const link = document.getElementById('signup') as HTMLAnchorElement;
const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
document.querySelector('small')!.textContent = location.host;
const syncQuery = '?service=sync&context=oauth_webchannel_v1';
if (signup) {
  setText(title, 'createAccount');
  setText(info, 'signupLoading');
  submit.disabled = true;
  field('password').autocomplete = 'new-password';
  field('confirm').required = true;
  field('confirm').parentElement!.hidden = false;
  setText(link, 'existingAccount');
  setText(submit, 'signupSync');
} else if (guide) {
  form.remove();
  setText(title, mobile ? 'mobile' : 'connect');
  setText(info, mobile ? 'mobileWeb' : 'connectInfo');
  field('guide').hidden = false;
  field('origin').textContent = location.origin;
  field('add').hidden = true;
  (document.getElementById('desktop') as HTMLDetailsElement).open = !mobile;
  (document.getElementById('mobile') as HTMLDetailsElement).open = mobile;
  function copy(id: string, text: string) {
    field(id).onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        setText(field(id), 'copied');
      } catch { setText(field(id), () => text); }
    };
  }
  copy('copy-origin', location.origin);
  field('mobile-origin').textContent = location.origin;
  copy('copy-mobile', location.origin);
  field('token-server').textContent = location.origin + '/1.0/sync/1.5';
  copy('copy-token', field('token-server').textContent);
}

let firstSignup = false;
async function registration() {
  const response = await fetch('/api/setup');
  if (!response.ok) throw new Error();
  const { needsSetup } = await response.json();
  if (signup) {
    setText(title, needsSetup ? 'firstAdmin' : 'createAccount');
    setText(info, needsSetup ? 'firstInfo' : 'requestInfo');
    firstSignup = needsSetup;
    setText(submit, needsSetup ? 'signupSync' : 'requestAccount');
    field('setup-code').required = needsSetup;
    field('setup-code').parentElement!.hidden = !needsSetup;
    // A request has no Firefox session yet, so there is no device to name.
    field('label').hidden = !needsSetup;
    submit.disabled = false;
  } else if (needsSetup) {
    setText(link, 'signupSync');
    field('setup').hidden = false;
    setText(info, 'firstPrompt');
  }
}
async function prepareLogin() {
  const browser = await firefoxStatus();
  if (!browser) return location.replace('/settings');
  if (browser.locked && browser.hasSyncKey !== true) {
    setText(title, 'unlock');
    setText(info, 'unlockInfo');
    return;
  }
  if (browser.hasSyncKey === false) {
    if (signup) return location.replace('/' + syncQuery);
    setText(title, 'recover');
    setText(info, 'recoverInfo');
    setText(submit, 'reauth');
    form.hidden = false;
    return;
  }
  // Older Firefox builds do not report local key availability. Keep the OAuth sign-in route usable.
  const auth = location.pathname === '/oauth' && browser.hasSyncKey === undefined ? undefined : browser.authorization;
  if (auth && (await fetch('/v1/session/status', { headers: { authorization: auth }, redirect: 'error' })).ok) {
    location.replace('/settings');
    return;
  }
  showForm();
}

function showForm() {
  // Desktop gets a fresh flow from Firefox. Only native clients need to
  // preserve their original PKCE parameters when switching forms.
  link.href = native ? (signup ? '/oauth' : '/oauth/signup') + location.search
    : (signup ? '/' : '/signup') + syncQuery;
  link.hidden = form.hidden = false;
  if (!native || signup) registration().catch(() => {
    if (signup) setText(info, 'setupFailed');
  });
}

if (native) {
  if (!signup) setText(info, 'nativeInfo');
  setText(status, 'checking');
  channel('fxa_status', {}, true).then(() => {
    setText(status, () => '');
    showForm();
  }).catch(() => {
    // Android can register its custom-origin WebChannel after this document
    // was created. Reopen it once before showing any password inputs.
    if (native.client_id === ANDROID && location.hash !== '#retry') {
      history.replaceState(null, '', location.pathname + location.search + '#retry');
      location.reload();
      return;
    }
    setText(status, 'nativeUnavailable');
    link.hidden = true;
  });
} else if (!guide) {
  if (mobile || mobileClient(url.searchParams.get('client_id'))) location.replace('/settings');
  else prepareLogin().catch(() => setText(status, 'failed'));
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (form.hidden || submit.disabled) return;
  submit.disabled = true;
  let auth: string | undefined;
  let linked = false;
  try {
    const email = field('email').value.trim().toLowerCase();
    const password = field('password').value;
    if (signup && password !== field('confirm').value) throw new UIError('passwordMismatch');
    if (signup && !firstSignup) {
      const { authPW } = await derive(password, email, location.origin);
      await post('/api/signup', { email, authPW });
      form.reset();
      form.hidden = true;
      setText(title, 'requested');
      setText(info, 'requestedInfo');
      setText(status, () => '');
      return;
    }
    setText(status, 'checking');
    // Desktop always obtains a fresh flow directly from Firefox. On mobile
    // only the native app receives the code, and it must prove the PKCE verifier.
    const flow = native ?? await channel<Flow>('oauth_flow_begin', { scopes: [syncScope, 'profile'] });
    if (!flow?.keys_jwk || (!native && flow.client_id !== desktopClient)) throw new UIError('unsupported');
    const keys = await derive(password, email, location.origin);
    const account = await post<Account>(signup ? '/api/signup' : '/api/login',
      { email, authPW: keys.authPW, setupCode: firstSignup ? field('setup-code').value.trim() : undefined,
        deviceName: field('device-name').value.trim() || undefined });
    const { uid, sessionToken, generation } = account;
    auth = await sessionHeader(sessionToken);
    form.reset();
    if (!(await channel('can_link_account', { uid, email }, !!native)).ok) throw new UIError('cancelled');
    const { keys_jwk, ...params } = flow;
    const keys_jwe = await keys.wrap(uid, generation, keys_jwk);
    const grant = await post<{ code: string; state: string }>('/v1/oauth/authorization', { ...params, keys_jwe }, auth);
    if (grant.state !== flow.state) throw new UIError('stateMismatch');
    const details = { email, uid, sessionToken, verified: !!native, services: { sync: {} } };
    if (native) {
      notifyMobile('login', details);
      notifyMobile('oauth_login', { ...grant, action: signup ? 'signup' : 'signin', services: details.services });
      linked = true;
      form.hidden = link.hidden = true;
      setText(status, 'nativeSent');
      return;
    }
    await channel('login', details);
    linked = true;
    await channel('oauth_login', grant);
    // Sync is already linked. A temporary web login failure must not repeat enrollment.
    await resumeAccount(auth, { email, authPW: keys.authPW }).catch(() => false);
    field('setup').hidden = true;
    form.hidden = link.hidden = true;
    field('guide').hidden = true;
    field('add').hidden = false;
    setText(title, 'linked');
    setText(info, 'linkedInfo');
    setText(status, () => '');
    document.body.dataset.connected = 'true';
  } catch (error) {
    if (auth && !linked) await post('/v1/session/destroy', {}, auth).catch(() => {});
    setText(status, errorLabel(error));
    submit.disabled = false;
  }
});
