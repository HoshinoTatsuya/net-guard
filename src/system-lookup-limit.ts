import { libuvPoolSize } from './libuv-pool-size';

/**
 * How many system lookups (`getaddrinfo`) the package keeps in the libuv pool
 * at once. libuv gives "slow" work (and getaddrinfo is exactly that)
 * at most `(threads + 1) / 2` threads (4 → 2); the other lookups of the process
 * (a DB driver, Redis, a cloud client call the same `dns.lookup`) wait in the same
 * queue. The package takes one less than the quota: at least one thread of the slow
 * quota always remains for the process. A pool of one or two threads gives a ceiling of 1
 * (it cannot be lower: the lookup would not run at all).
 */
export function systemLookupLimit(env: NodeJS.ProcessEnv = process.env): number {
  const slowQuota = Math.floor((libuvPoolSize(env) + 1) / 2);
  return Math.max(1, slowQuota - 1);
}
