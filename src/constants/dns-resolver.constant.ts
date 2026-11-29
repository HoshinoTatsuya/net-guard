import { deepFreeze } from '../deep-freeze';

/**
 * Which resolver the package uses to resolve names (the `resolver` option).
 *
 * - `cAres`, the default: `dns.Resolver` (c-ares). Queries go over sockets in the
 *   event loop and do not occupy the libuv thread pool; the timeout CANCELS the query
 *   (`resolver.cancel()`), not only releases the caller. Does not read
 *   `/etc/hosts` and nsswitch, does not apply `search` from resolv.conf.
 * - `system`: `dns.lookup` (`getaddrinfo`): sees `/etc/hosts`, nsswitch,
 *   mDNS. Occupies a pool thread for the whole lookup, and the package timeout does NOT
 *   free the thread, so there are never more concurrent system lookups than the
 *   process-wide ceiling; beyond it, an immediate rejection.
 */
export const DNS_RESOLVER = {
  cAres: 'c-ares',
  system: 'system',
} as const;

deepFreeze(DNS_RESOLVER);
