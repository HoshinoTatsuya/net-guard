import { deepFreeze } from '../deep-freeze';

/**
 * The global slots where undici keeps the process-wide dispatcher (`setGlobalDispatcher`).
 * Measured on 2026-12-14: Node 24.22.1 (bundled undici 7.30.1) reads `v1` for its built-in `fetch`,
 * Node 26.13.1 (bundled undici 8.12.4) reads `v2`. The undici package 7.10.0 writes only `v1`, so on
 * Node 26 its `setGlobalDispatcher` leaves the built-in `fetch` unguarded, without an error; the
 * package 8.12.4 writes the dispatcher to `v2` and a compatibility wrapper to `v1`, the package 8.0.0
 * only `v2` (so Node 24's built-in `fetch` stays unguarded after it).
 */
export const UNDICI_DISPATCHER_SLOTS = {
  v1: Symbol.for('undici.globalDispatcher.1'),
  v2: Symbol.for('undici.globalDispatcher.2'),
} as const;

deepFreeze(UNDICI_DISPATCHER_SLOTS);
