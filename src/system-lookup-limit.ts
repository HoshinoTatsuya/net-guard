import { LIBUV_THREADPOOL } from './constants/libuv-threadpool.constant';

/**
 * How many system lookups (`getaddrinfo`) the package keeps in the libuv pool
 * at once. libuv gives "slow" work (and getaddrinfo is exactly that)
 * at most `(threads + 1) / 2` threads (4 → 2); the other lookups of the process
 * (a DB driver, Redis, a cloud client call the same `dns.lookup`) wait in the same
 * queue. The package takes one less than the quota: at least one thread of the slow
 * quota always remains for the process. A pool of one or two threads gives a ceiling of 1
 * (it cannot be lower: the lookup would not run at all).
 *
 * libuv reads the pool size from `UV_THREADPOOL_SIZE` once, on the first
 * use of the pool; here it is the same value from the environment.
 */
export function systemLookupLimit(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env.UV_THREADPOOL_SIZE);
  const pool =
    Number.isInteger(parsed) && parsed >= 1
      ? Math.min(parsed, LIBUV_THREADPOOL.maxSize)
      : LIBUV_THREADPOOL.defaultSize;
  const slowQuota = Math.floor((pool + 1) / 2);
  return Math.max(1, slowQuota - 1);
}
