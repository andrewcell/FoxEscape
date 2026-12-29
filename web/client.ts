import { ANDROID, mobileFlow } from '../mobile.ts';
import { errorLabel, initLanguage, setText, UIError } from './i18n.ts';
import { channel, notifyMobile, firefoxStatus, resumeAccount } from './firefox.ts';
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
    if (response.status === 403) throw new UIError(firstSignup ? 'setupInvalid' : 'inviteInvalid');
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
const native = mobileFlow(new URL(location.href));
const signup = location.pathname === '/signup' || (!!native && location.pathname === '/oauth/signup');
const title = document.querySelector('h1')!;
const info = document.querySelector('p')!;
const link = document.getElementById('signup') as HTMLAnchorElement;
const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
document.querySelector('small')!.textContent = location.host;
if (signup) {
  setText(title, 'createAccount');
  setText(info, 'signupLoading');
  submit.disabled = true;
  field('password').autocomplete = 'new-password';
  field('confirm').required = true;
  field('confirm').parentElement!.hidden = false;
  link.href = native ? '/oauth' + location.search : '/';
  setText(link, 'existingAccount');
  setText(submit, 'signupSync');
} else if (location.pathname === '/connect') {
  setText(title, mobile ? 'mobile' : 'connect');
  setText(info, mobile ? 'mobileWeb' : 'connectInfo');
  field('guide').hidden = false;
  field('origin').textContent = location.origin;
  field('add').hidden = link.hidden = true;
  (document.getElementById('desktop') as HTMLDetailsElement).open = !mobile;
  (document.getElementById('mobile') as HTMLDetailsElement).open = mobile;
  (document.getElementById('label') as HTMLDetailsElement).open = true;
  setText(submit, 'connect');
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
    setText(info, needsSetup ? 'firstInfo' : 'invitedInfo');
    firstSignup = needsSetup;
    setText(field('invite').parentElement!.querySelector('span')!, needsSetup ? 'setupCode' : 'inviteCode');
    field('invite').type = needsSetup ? 'password' : 'text';
    field('invite').required = true;
    field('invite').parentElement!.hidden = false;
    submit.disabled = false;
  } else if (needsSetup) {
    setText(link, 'signupSync');
    field('setup').hidden = false;
    setText(info, 'firstPrompt');
  }
}
async function prepareLogin() {
  const browser = await firefoxStatus();
  if (browser?.locked && browser.hasSyncKey !== true) {
    setText(title, 'unlock');
    setText(info, 'unlockInfo');
    link.hidden = field('guide').hidden = true;
    return;
  }
  if (browser?.hasSyncKey === false) {
    setText(title, 'recover');
    setText(info, 'recoverInfo');
    setText(submit, 'reauth');
    link.hidden = field('guide').hidden = true;
    form.hidden = false;
    return;
  }
  // Older Firefox builds do not report local key availability. Keep the OAuth sign-in route usable.
  const auth = location.pathname === '/oauth' && browser?.hasSyncKey === undefined ? undefined : browser?.authorization;
  if (auth && (await fetch('/v1/session/status', { headers: { authorization: auth }, redirect: 'error' })).ok) {
    location.replace('/settings');
    return;
  }
  form.hidden = false;
}

if (native) {
  if (!signup) {
    link.href = '/oauth/signup' + location.search;
    setText(info, 'nativeInfo');
  }
  form.hidden = true;
  setText(status, 'checking');
  channel('fxa_status', {}, true).then(() => {
    setText(status, () => '');
    form.hidden = false;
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
} else if (location.pathname === '/connect' && (mobile || location.hash === '#guide')) {
  form.hidden = true;
} else if (mobile && !signup) {
  setText(title, 'mobileAccount');
  setText(info, 'mobileAccountInfo');
  link.href = '/connect';
  setText(link, 'mobileGuide');
} else if (!signup) {
  prepareLogin().catch(() => { form.hidden = false; });
} else form.hidden = false;
if (signup || (!mobile && !native && !link.hidden)) registration().catch(() => {
  if (signup) setText(info, 'setupFailed');
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled) return;
  submit.disabled = true;
  let auth: string | undefined;
  let linked = false;
  try {
    const email = field('email').value.trim().toLowerCase();
    const password = field('password').value;
    if (signup && password !== field('confirm').value) throw new UIError('passwordMismatch');
    setText(status, 'checking');
    // Desktop always obtains a fresh flow directly from Firefox. On mobile
    // only the native app receives the code, and it must prove the PKCE verifier.
    const flow = native ?? await channel<Flow>('oauth_flow_begin', { scopes: [syncScope, 'profile'] });
    if (!flow?.keys_jwk || (!native && flow.client_id !== '5882386c6d801776')) throw new UIError('unsupported');
    const keys = await derive(password, email, location.origin);
    const account = await post<Account>(signup ? '/api/signup' : '/api/login',
      { email, authPW: keys.authPW, [firstSignup ? 'setupCode' : 'invite']: field('invite').value.trim(),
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
