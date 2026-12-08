import { netGuardState } from './net-guard-state';
import { systemLookupPool } from './system-lookup-pool';
import { systemSlotRelease } from './system-slot-release';

/**
 * Take a system lookup slot. `null` means the ceiling is exhausted: the caller waits in
 * the package queue (`state.systemWaiting`) instead of queueing the lookup in the pool.
 * Otherwise a release function; it is called on the REAL `getaddrinfo` answer
 * (the pool thread is busy until then, the timeout does not free it). A released slot
 * passes to the first waiter without returning to the shared count. A repeated call
 * of the release does nothing: a slot is never returned twice.
 */
export function acquireSystemLookup(limit: number = systemLookupPool().limit): (() => void) | null {
  const state = netGuardState();
  if (state.systemInFlight >= limit) {
    return null;
  }
  state.systemInFlight++;
  return systemSlotRelease();
}
