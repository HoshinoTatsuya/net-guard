import type { NetGuardState } from './types/net-guard-state.type';

/**
 * A key in `globalThis`: two copies of the package in one process (a monorepo,
 * different versions in dependencies) share ONE libuv pool, hence one counter too.
 * A separate counter in each copy would let through twice as many lookups as the ceiling.
 * The first copy of the package creates the state, the others take the same one.
 */
export function netGuardState(): NetGuardState {
  const STATE_KEY = Symbol.for('@hoshinotatsuya/net-guard.state.v1');
  const holder = globalThis as { [STATE_KEY]?: NetGuardState };
  holder[STATE_KEY] ??= {
    blocked: new Map(),
    allowed: new Map(),
    systemInFlight: 0,
    systemRefused: 0,
    systemWaiting: [],
  };
  return holder[STATE_KEY];
}
