import { netGuardState } from './net-guard-state';
import { systemLookupLimit } from './system-lookup-limit';
import type { NetGuardStats } from './types/net-guard-stats.type';

/**
 * Per-process counters for metrics and analysis: SSRF attempts by rejection step and
 * system resolver occupancy. Shared by all copies of the package in the process.
 *
 * ```ts
 * const { blocked, allowed, systemLookups } = netGuardStats();
 * gauge.set(systemLookups.inFlight); // lookups the caller may have already abandoned
 * ```
 */
export function netGuardStats(): NetGuardStats {
  const state = netGuardState();
  return Object.freeze({
    blocked: Object.freeze(Object.fromEntries(state.blocked)),
    allowed: Object.freeze(Object.fromEntries(state.allowed ?? [])),
    systemLookups: Object.freeze({
      inFlight: state.systemInFlight,
      // Before the first system lookup: what the environment would give now, without fixing it.
      limit: state.systemPool?.limit ?? systemLookupLimit(),
      waiting: state.systemWaiting?.length ?? 0,
      refused: state.systemRefused,
    }),
  });
}
