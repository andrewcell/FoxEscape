import { sql, type Name } from 'drizzle-orm';

export interface SignupRequest { id: string; email: string; salt: string; verifier: string; created: number; expires: number }
export interface Account { uid: string; email: string; generation: number; salt: string; verifier: string }
export interface LoginSession {
  sid: string; uid: string; hawk: string; expires: number;
  device: string | null; name: string | null; type: string | null; seen: number | null; label: string | null;
}
interface Nonce { hash: string; expires: number }
interface Grant extends Nonce { sid: string }
interface AuthCode extends Grant { challenge: string; jwe: string; client_id: string | null; scope: string | null }
interface AccessToken extends Grant { scope: string; client_id: string | null }

export interface StoreOwner { owner: number; uid: string; kid: string; modified: number }
export interface Collection { owner: number; bucket: string; modified: number }
export interface RecordRow extends Collection {
  object_key: string | null; rid: string; payload: string; sortindex: number | null; expires: number;
}
interface StorageGrant extends Nonce { secret: string; token_hash: string }
export interface Batch { object_key: string | null; hash: string; owner: number; bucket: string; expires: number; items: string }

// Keep one typed table map for all three SQL dialects. Migrations own the DDL.
export type Table<T> = Name & { readonly row?: T };
function table<T>(name: string): Table<T> { return sql.identifier(name); }

export const ServerAdmin = table<{ id: number; uid: string | null }>('server_admin');
export const AdminSessions = table<Nonce & { uid: string; account_hash: string | null }>('admin_sessions');
export const AccountSessions = table<Nonce & { uid: string; sid: string | null }>('account_sessions');
export const SignupRequests = table<SignupRequest>('signup_requests');
export const Accounts = table<Account>('users');
export const Sessions = table<LoginSession>('sessions');
export const Codes = table<AuthCode>('codes');
export const RefreshTokens = table<Grant & { scope: string; client_id: string }>('refresh_tokens');
export const Tokens = table<AccessToken>('tokens');
export const Nonces = table<Nonce>('nonces');
export const Owners = table<StoreOwner>('sync_owners');
export const StorageGrants = table<StorageGrant>('sync_grants');
export const Collections = table<Collection>('sync_collections');
export const Records = table<RecordRow>('sync_records');
export const Batches = table<Batch>('sync_batches');
