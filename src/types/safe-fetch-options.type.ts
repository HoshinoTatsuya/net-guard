import type { FetchLike } from './fetch-like.type';
import type { OnBlocked } from './on-blocked.type';
import type { UrlCheckOptions } from './url-check-options.type';

/** Safe fetch settings. */
export interface SafeFetchOptions extends UrlCheckOptions {
  /**
   * A guarded undici dispatcher (`createGuardedDispatcher`) is REQUIRED:
   * the URL check looks only at the host form, while a name resolving to an
   * internal address and DNS rebinding are closed by the connection connector.
   */
  readonly dispatcher: unknown;
  /** `fetch` (the global one by default); the dispatcher must be compatible with it. */
  readonly fetch?: FetchLike;
  /** No more redirects than this (default `NET_GUARD_DEFAULTS.maxRedirects`). */
  readonly maxRedirects?: number;
  /** Response body ceiling, bytes (default `NET_GUARD_DEFAULTS.maxResponseBytes`). */
  readonly maxResponseBytes?: number;
  /** Ceiling of the whole request, redirects and body reading, ms (`NET_GUARD_DEFAULTS.fetchTimeoutMs`). */
  readonly timeoutMs?: number;
  /**
   * Headers that do NOT go to another origin on a redirect, in addition to
   * the built-in ones (`authorization`, `cookie`, `proxy-authorization`, `host`):
   * your own tokens (`x-api-key`, `x-auth-token`) that fetch does not know about.
   * Case-insensitive; an invalid name is an exception at creation.
   */
  readonly sensitiveHeaders?: readonly string[];
  /** Audit hook: a URL check rejection (the first one and every redirect). */
  readonly onBlocked?: OnBlocked;
}
