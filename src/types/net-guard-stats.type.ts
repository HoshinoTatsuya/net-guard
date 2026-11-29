import type { BlockStage } from './block-stage.type';

/** A snapshot of the per-process package counters (`netGuardStats()`). */
export interface NetGuardStats {
  /** Guard rejections since process start, by step; steps without rejections are absent. */
  readonly blocked: Readonly<Partial<Record<BlockStage, number>>>;
  /** System lookups (`resolver: 'system'`). */
  readonly systemLookups: {
    /** Currently in the libuv pool (until the real getaddrinfo answer, not until the timeout). */
    readonly inFlight: number;
    /** Concurrency ceiling, from `UV_THREADPOOL_SIZE`. */
    readonly limit: number;
    /** Waiting for a slot in the package queue (not in the libuv pool). */
    readonly waiting: number;
    /** Refused since process start: the wait queue was full (`SYSTEM_LOOKUP.maxWaiting`). */
    readonly refused: number;
  };
}
