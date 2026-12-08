import type { BlockStage } from './block-stage.type';

/** A snapshot of the per-process package counters (`netGuardStats()`). */
export interface NetGuardStats {
  /** Guard rejections since process start, by step; steps without rejections are absent. */
  readonly blocked: Readonly<Partial<Record<BlockStage, number>>>;
  /**
   * Connections admitted by allow rules since process start, by rule label (labels come only from
   * `createAllowRules`, so the keys are bounded by the rules, not by traffic); rules without
   * admissions are absent. Rule sets with the same label share its count.
   */
  readonly allowed: Readonly<Record<string, number>>;
  /** System lookups (`resolver: 'system'`). */
  readonly systemLookups: {
    /** Currently in the libuv pool (until the real getaddrinfo answer, not until the timeout). */
    readonly inFlight: number;
    /** Concurrency ceiling, from `UV_THREADPOOL_SIZE` as read at the first system lookup (before it: as the environment would give it now). */
    readonly limit: number;
    /** Waiting for a slot in the package queue (not in the libuv pool). */
    readonly waiting: number;
    /** Refused since process start: the wait queue was full (`SYSTEM_LOOKUP.maxWaiting`). */
    readonly refused: number;
  };
}
