/** Ceilings of a client with redirects (axios, got). */
export interface GuardedClientLimits {
  /** No more redirects than this (default `NET_GUARD_DEFAULTS.maxRedirects`). */
  readonly maxRedirects?: number;
  /** Response body ceiling, bytes (default `NET_GUARD_DEFAULTS.maxResponseBytes`). */
  readonly maxResponseBytes?: number;
  /** Request ceiling, ms (default `NET_GUARD_DEFAULTS.fetchTimeoutMs`). */
  readonly timeoutMs?: number;
}
