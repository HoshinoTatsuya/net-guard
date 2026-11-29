import type { GuardedLookupOptions } from './guarded-lookup';
import type { AllowedPorts } from './types/allowed-ports.type';

/** Connection guard settings: the policy, the resolver, the audit hook and the target ports. */
export interface ConnectionGuardOptions extends GuardedLookupOptions {
  /**
   * Target ports (default `NET_GUARD_DEFAULTS.allowedPorts`: 80 and 443).
   * `'any'` means the port is not checked.
   */
  readonly allowedPorts?: AllowedPorts;
}
