import type { BlockStage } from './block-stage.type';

/** Mutable per-process package state: rejection counters and system lookups. */
export interface NetGuardState {
  /** Guard rejections by step. */
  readonly blocked: Map<BlockStage, number>;
  /**
   * Connections admitted by allow rules, by rule label. Optional: the state could have been
   * created by a package copy older than 0.11.0; the first use adds it.
   */
  allowed?: Map<string, number>;
  /** System lookups (`getaddrinfo`) currently in the libuv pool, until the REAL answer, not until the timeout. */
  systemInFlight: number;
  /** System lookups refused beyond the ceiling (the wait queue is full). */
  systemRefused: number;
  /**
   * Lookups waiting for a slot: they get a released slot in turn. The field
   * is optional: the state could have been created by a package copy older than 0.7.0.
   */
  systemWaiting?: Array<(release: () => void) => void>;
  /**
   * The libuv pool size and the system lookup ceiling, read once at the first system lookup
   * (`systemLookupPool`). Optional: absent until then, and in a state created by a copy older than 0.11.0.
   */
  systemPool?: { readonly size: number; readonly limit: number };
}
