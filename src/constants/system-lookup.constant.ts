/** Queue of system lookups (`resolver: 'system'`) waiting for a free slot. */
export const SYSTEM_LOOKUP = {
  /**
   * No more waiters than this: beyond it, an immediate `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY`.
   * Every wait is removed by the caller's timeout anyway (`lookupTimeoutMs`);
   * the ceiling bounds memory when a slot hangs while requests keep coming.
   */
  maxWaiting: 1024,
} as const;
