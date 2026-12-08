/**
 * The mark `createGuardedDispatcher` puts on every dispatcher it returns, a `Symbol.for` key so
 * that another copy of the package in the same process (a monorepo, two versions in dependencies)
 * recognises it. `createSafeFetch` refuses a dispatcher without it: its URL check sees only the host
 * form, and a name resolving to an internal address or DNS rebinding is closed only by the guarded
 * connector. `compose()` keeps the mark (undici returns a Proxy over the same Agent). Setting the key
 * by hand on another dispatcher switches that protection off; it exists for the package, not for you.
 */
export const GUARDED_DISPATCHER_BRAND: unique symbol = Symbol.for(
  '@hoshinotatsuya/net-guard/guarded-dispatcher',
);
