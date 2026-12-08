import type { GuardedLookupOptions } from './guarded-lookup';
import type { AllowRules } from './types/allow-rules.type';
import type { AllowedPorts } from './types/allowed-ports.type';
import type { OnAllowedByRule } from './types/on-allowed-by-rule.type';

/** Connection guard settings: the policy, the resolver, the audit hooks, the target ports and the allow rules. */
export interface ConnectionGuardOptions extends GuardedLookupOptions {
  /**
   * Target ports (default `NET_GUARD_DEFAULTS.allowedPorts`: 80 and 443).
   * `'any'` means the port is not checked.
   */
  readonly allowedPorts?: AllowedPorts;
  /**
   * Exact allow rules (`createAllowRules`): an origin a rule names is admitted only to the
   * addresses the rule names, whatever the built-in policy, the extras and `allowedPorts` say;
   * everything else is decided as without rules. Only the object `createAllowRules` returns.
   */
  readonly allow?: AllowRules;
  /** Audit hook: every connection an allow rule admitted (see `OnAllowedByRule`). */
  readonly onAllowedByRule?: OnAllowedByRule;
}
