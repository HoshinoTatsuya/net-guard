import type { ClientHttp2Session, SecureClientSessionOptions } from 'node:http2';

/** `http2.connect` with the guard: the same signature, without `createConnection` (it is our own). */
export type GuardedHttp2Connect = (
  authority: string | URL,
  options?: Omit<SecureClientSessionOptions, 'createConnection' | 'lookup'>,
  listener?: (session: ClientHttp2Session) => void,
) => ClientHttp2Session;
