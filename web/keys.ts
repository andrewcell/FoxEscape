import { UIError } from './i18n.ts';
import { CompactEncrypt, base64url, importJWK } from 'jose';

export const syncScope = 'https://identity.mozilla.com/apps/oldsync';
const bytes = (text: string) => new TextEncoder().encode(text);
const hex = (data: ArrayBuffer) => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
const protocol = 'identity.mozilla.com/picl/v1/';

async function expand(raw: ArrayBuffer, info: string, length = 32) {
  const key = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: bytes(info) }, key, length * 8);
}

// This private login protocol is shared by our own content page and auth API only.
// Never send the root, kB, or the resulting Sync key to the account server in clear.
// The mini-fxa/v1 labels are part of the persisted key format and survive branding changes.
export async function derive(password: string, email: string, origin: string) {
  const pw = await crypto.subtle.importKey('raw', bytes(password), 'PBKDF2', false, ['deriveBits']);
  const root = await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt: bytes('mini-fxa/v1/' + origin + '/' + email), hash: 'SHA-256', iterations: 600000
  }, pw, 256);
  return {
    authPW: hex(await expand(root, 'mini-fxa/v1/auth')),
    async wrap(uid: string, generation: number, encodedJwk: string) {
      const jwk = JSON.parse(new TextDecoder().decode(base64url.decode(encodedJwk)));
      if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || jwk.d) throw new UIError('invalidKey');
      const pub = await importJWK(jwk, 'ECDH-ES');
      const kb = await expand(root, 'mini-fxa/v1/kB/' + uid);
      const hash = await crypto.subtle.digest('SHA-256', kb);
      const kid = generation + '-' + base64url.encode(new Uint8Array(hash, 0, 16));
      const k = base64url.encode(new Uint8Array(await expand(kb, protocol + 'oldsync', 64)));
      const scoped = { [syncScope]: { scope: syncScope, kty: 'oct', kid, k } };
      return new CompactEncrypt(bytes(JSON.stringify(scoped)))
        .setProtectedHeader({ alg: 'ECDH-ES', enc: 'A256GCM' }).encrypt(pub);
    }
  };
}

export async function sessionHeader(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new UIError('invalidSession');
  const raw = Uint8Array.from(token.match(/../g)!, pair => parseInt(pair, 16));
  const id = await expand(raw.buffer, protocol + 'sessionToken');
  return 'Bearer fxs_' + hex(id);
}
