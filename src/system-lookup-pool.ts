import { libuvPoolSize } from './libuv-pool-size';
import { netGuardState } from './net-guard-state';
import { systemLookupLimit } from './system-lookup-limit';

/**
 * The pool size and ceiling the process uses, read ONCE, at the first system lookup, and kept in the
 * shared state (every copy of the package uses the same pool). libuv reads `UV_THREADPOOL_SIZE` once,
 * at the first use of the pool, and a getaddrinfo is such a use; measured on Node 24.22.1 with eight
 * equal pool tasks (the ones finishing in the first wave ran on their own thread):
 * - `process.env.UV_THREADPOOL_SIZE = '8'` in the body of an ESM entry, after its imports (this module
 *   included) were evaluated: 8 in the first wave. A value read when this module loads would have been 4;
 * - the same assignment after one `fs.readFile` had run: 4 in the first wave. A value read on every lookup
 *   (before 0.11.0) would have been 8: a ceiling for a pool that was never resized.
 * What stays unseen: the pool started by other work (fs, crypto, zlib) and the variable changed after that,
 * before the first system lookup. Set it in the environment of the process, not in code.
 */
export function systemLookupPool(): { readonly size: number; readonly limit: number } {
  const state = netGuardState();
  state.systemPool ??= Object.freeze({
    size: libuvPoolSize(process.env),
    limit: systemLookupLimit(process.env),
  });
  return state.systemPool;
}
