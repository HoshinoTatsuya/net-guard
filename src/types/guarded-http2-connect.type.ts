import type { ClientHttp2Session, SecureClientSessionOptions } from 'node:http2';

/**
 * `http2.connect` with the guard: the same signature, without `createConnection` and `lookup` (they
 * are our own) and without `path` and `socket` (a connection without the host check; refused).
 */
export type GuardedHttp2Connect = (
  authority: string | URL,
  options?: Omit<SecureClientSessionOptions, 'createConnection' | 'lookup' | 'path' | 'socket'>,
  listener?: (session: ClientHttp2Session) => void,
) => ClientHttp2Session;
