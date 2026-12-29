export const ANDROID = 'a2270f727f45f648';
export const IOS = '1b1a3e44c54fbb58';
export const SESSION_SCOPE = 'https://identity.mozilla.com/tokens/session';
const sync = 'https://identity.mozilla.com/apps/oldsync';

export function mobileClient(id: unknown): id is typeof ANDROID | typeof IOS {
  return id === ANDROID || id === IOS;
}

export function mobileScopes(scope: unknown): scope is string {
  if (typeof scope !== 'string' || scope.length > 255) return false;
  const list = scope.split(' ');
  return list.includes(sync) && list.includes('profile') &&
    list.every(item => [sync, 'profile', SESSION_SCOPE].includes(item));
}

// Both native clients start PKCE themselves. Never redirect a code to a URL
// supplied by a page, or fall back to a desktop enrollment with these keys.
export function mobileFlow(url: URL) {
  const q = url.searchParams;
  const client_id = q.get('client_id');
  if (!mobileClient(client_id)) return;
  const state = q.get('state'), scope = q.get('scope');
  const code_challenge = q.get('code_challenge'), keys_jwk = q.get('keys_jwk');
  if (!['/oauth', '/oauth/force_auth', '/oauth/signin', '/oauth/signup'].includes(url.pathname) ||
      q.get('context') !== 'oauth_webchannel_v1' || q.get('response_type') !== 'code' ||
      q.get('access_type') !== 'offline' || q.has('redirect_uri') || q.get('code_challenge_method') !== 'S256' ||
      [...q.keys()].some(k => q.getAll(k).length !== 1) || !mobileScopes(scope) ||
      !state || !/^[\w-]{16,128}$/.test(state) || !code_challenge || !/^[\w-]{43}$/.test(code_challenge) ||
      !keys_jwk || !/^[\w-]{32,2048}$/.test(keys_jwk)) return;
  return { client_id, state, code_challenge, code_challenge_method: 'S256', scope, keys_jwk };
}
