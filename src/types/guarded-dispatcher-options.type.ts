import type { GuardedConnectOptions } from './guarded-connect-options.type';

/** Settings of the guarded undici dispatcher: the guard, `connect` (TLS, timeouts) and `Agent` settings. */
export interface GuardedDispatcherOptions extends GuardedConnectOptions {
  /** `undici.Agent` settings (`keepAliveTimeout`, `connections`…); `connect` is the exception here, it is our own. */
  readonly agent?: Record<string, unknown>;
}
