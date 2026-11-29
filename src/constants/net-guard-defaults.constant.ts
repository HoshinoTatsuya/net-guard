import { deepFreeze } from '../deep-freeze';

export const NET_GUARD_DEFAULTS = {
  /**
   * DNS wait ceiling. The default resolver (c-ares) CANCELS the query
   * when it is reached. The system one (`resolver: 'system'`) only releases the caller:
   * the libuv pool thread stays busy until the real getaddrinfo answer, which is why it
   * also has a process-wide ceiling of concurrent lookups.
   */
  lookupTimeoutMs: 10_000,
  /**
   * Default target ports (`allowedPorts`): SSRF to an internal port
   * of a public address (Redis on :6379, a panel on :8080) is the same attack class
   * as to an internal address. Other ports explicitly, `'any'` without a check.
   */
  allowedPorts: [80, 443],
  /** Default URL schemes (`allowedSchemes`): the safe fetch and `nonPublicUrlReason`. */
  allowedSchemes: ['http:', 'https:'],
  /** Safe fetch: no more redirects than this (each one is checked again). */
  maxRedirects: 5,
  /** Safe fetch: response body ceiling, bytes (10 MiB). */
  maxResponseBytes: 10 * 1024 * 1024,
  /** Safe fetch: ceiling of the whole request, redirects and body reading, ms. */
  fetchTimeoutMs: 30_000,
} as const;

deepFreeze(NET_GUARD_DEFAULTS);
