import { netGuardState } from './net-guard-state';

/** Releasing a taken slot: hand it to the first waiter, otherwise return it to the shared count. */
export function systemSlotRelease(): () => void {
  const state = netGuardState();
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const next = state.systemWaiting?.shift();
    if (next === undefined) {
      state.systemInFlight--;
      return;
    }
    next(systemSlotRelease());
  };
}
