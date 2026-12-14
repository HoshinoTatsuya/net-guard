import { deepFreeze } from '../deep-freeze';

/**
 * The requests `installProcessGuard` sends to prove that each process-wide client goes through the
 * guard. The targets are in `0.0.0.0/8`, which the policy always refuses and an allow rule cannot
 * name (an exception at `createAllowRules`), so a guarded client refuses them before connecting
 * whatever the options; an unguarded one gets an immediate local error (`0.0.0.x` is not routable).
 * One host per client, so the refusal of each is told apart in `onBlocked` by its target.
 */
export const PROCESS_GUARD_PROBES = {
  /** Ceiling of each probe, ms: a guarded client refuses at once, this only bounds a broken one. */
  timeoutMs: 3000,
  urls: {
    builtInFetch: 'http://0.0.0.1/',
    undiciFetch: 'http://0.0.0.2/',
    http: 'http://0.0.0.3/',
    https: 'https://0.0.0.4/',
  },
} as const;

deepFreeze(PROCESS_GUARD_PROBES);
