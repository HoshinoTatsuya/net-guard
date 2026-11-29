import { NET_GUARD_DEFAULTS } from './constants/net-guard-defaults.constant';
import { valueText } from './value-text';

/** The Node timer ceiling: above it setTimeout fires after 1 ms. */
const MAX_TIMER_MS = 2_147_483_647;

/** DNS wait ceiling from the settings; a typo is an exception, not "no ceiling". */
export function lookupTimeoutMs(value: number | undefined): number {
  const timeout = value ?? NET_GUARD_DEFAULTS.lookupTimeoutMs;
  if (!Number.isInteger(timeout) || timeout <= 0 || timeout > MAX_TIMER_MS) {
    throw new Error(`lookupTimeoutMs must be an integer from 1 to ${MAX_TIMER_MS}, got ${valueText(value)}`);
  }
  return timeout;
}
