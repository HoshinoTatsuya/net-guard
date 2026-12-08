/** The keys a caller of `createGuardedAxios` (or of `create` on its instance) may not set. */
export const FIXED_AXIOS_KEYS = Object.freeze([
  'httpAgent',
  'httpsAgent',
  'proxy',
  'httpVersion',
  'adapter',
  'transport',
  'socketPath',
] as const);
