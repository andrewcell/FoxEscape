import { UIError } from './i18n.ts';
import { sessionHeader } from './keys.ts';

function sendMessage(command: string, data: object, messageId: string) {
  dispatchEvent(new CustomEvent('WebChannelMessageToChrome', {
    bubbles: true, detail: JSON.stringify({ id: 'account_updates', message: { command, data, messageId } })
  }));
}

// The mobile handlers consume these notifications without sending a reply.
export function notifyMobile(name: 'login' | 'oauth_login', data: object) {
  sendMessage('fxaccounts:' + name, data, String(crypto.getRandomValues(new Uint32Array(1))[0]));
}

export function channel<T = { ok: boolean }>(name: string, data: object, numericId = false): Promise<T> {
  const command = 'fxaccounts:' + name;
  const messageId = numericId ? String(crypto.getRandomValues(new Uint32Array(1))[0]) : crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const starting = name === 'oauth_flow_begin';
    const status = name === 'fxa_status';
    let retries = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const send = () => sendMessage(command, data, messageId);
    const timeout = setTimeout(() => {
      removeEventListener('WebChannelMessageToContent', receive);
      clearTimeout(retry);
      reject(new UIError('timeout'));
    }, status ? (numericId ? 6500 : 2600) : starting ? 10000 : 60000);
    function receive(event: Event) {
      const detail = (event as CustomEvent).detail;
      const packet = typeof detail === 'string' ? JSON.parse(detail) : detail;
      const message = packet?.message;
      // A new profile may not have registered the Firefox account listener at first paint.
      if (!numericId && (starting || status) && packet?.id === 'account_updates' && message?.errno === 2 && retries++ < 8) {
        retry = setTimeout(send, status ? 300 : 750);
        return;
      }
      if (packet?.id !== 'account_updates' || String(message?.messageId) !== messageId || message.command !== command) return;
      clearTimeout(timeout);
      clearTimeout(retry);
      removeEventListener('WebChannelMessageToContent', receive);
      if (message.error || message.data?.error) reject(new UIError('channelError', name));
      else resolve(message.data);
    }
    addEventListener('WebChannelMessageToContent', receive);
    send();
    if (numericId && status) {
      const poll = () => {
        send();
        if (++retries < 5) retry = setTimeout(poll, 1000);
      };
      retry = setTimeout(poll, 1000);
    }
  });
}

export const desktopClient = '5882386c6d801776';
type FirefoxUser = { sessionToken?: string; hasSyncKey?: boolean; primaryPasswordLocked?: boolean };

// A valid session can survive the loss of the local Sync key. Only the server authenticates the session.
export async function firefoxStatus() {
  if (!navigator.userAgent.includes('Firefox/')) return;
  try {
    const result = await channel<{ clientId?: string; signedInUser?: FirefoxUser }>('fxa_status', {});
    if (!result || (result.clientId && result.clientId !== desktopClient)) return;
    // A connected channel can report a signed-out browser on the first visit.
    const user = result.signedInUser;
    return {
      authorization: user?.sessionToken ? await sessionHeader(user.sessionToken) : undefined,
      hasSyncKey: user?.hasSyncKey,
      locked: user?.primaryPasswordLocked
    };
  } catch { /* Firefox may be unconfigured, private or signed out. */ }
}

const logoutKey = 'foxescape.web.signedOut';
export function setSignedOut(value: boolean) {
  try {
    if (value) localStorage.setItem(logoutKey, '1');
    else localStorage.removeItem(logoutKey);
  } catch { /* Storage may be disabled. */ }
}

type Credentials = { email: string; authPW: string };

// Only a fresh password sign-in can also authenticate the administrator.
// If it fails, /admin still offers its own sign-in form.
export async function signInAdmin(credentials: Credentials) {
  await fetch('/api/admin/login', {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...credentials, linkAccount: true })
  }).catch(() => {});
}

export async function resumeAccount(authorization?: string, credentials?: Credentials) {
  const enrolling = !!authorization;
  if (!authorization) {
    try { if (localStorage.getItem(logoutKey)) return false; } catch { return false; }
    authorization = (await firefoxStatus())?.authorization;
  }
  if (!authorization) return false;
  const headers = { authorization };
  const start = () => fetch('/api/account/firefox', { method: 'POST', headers, redirect: 'error' });
  let res = await start();
  // On reauthentication Firefox can finish OAuth before registering its replacement device.
  if (enrolling && res.status === 401) {
    await new Promise(resolve => setTimeout(resolve, 750));
    res = await start();
  }
  if (res.ok) {
    setSignedOut(false);
    if (credentials && (await res.json()).admin) await signInAdmin(credentials);
  }
  return res.ok;
}
