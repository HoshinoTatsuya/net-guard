/**
 * The keys a caller of `createGuardedGot` may not set in its defaults: the guard sets or refuses them
 * (`http2: false` is accepted: it is the guard's own value).
 */
export const FIXED_GOT_KEYS = Object.freeze([
  'agent',
  'request',
  'http2',
  'h2session',
  'createConnection',
] as const);
