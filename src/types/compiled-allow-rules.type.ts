import type { AllowRules } from './allow-rules.type';
import type { CompiledAllowRule } from './compiled-allow-rule.type';

/** A rule set after validation: the rules, the exact-match map and the near-miss index. */
export interface CompiledAllowRules {
  readonly rules: readonly CompiledAllowRule[];
  /** By `scheme//host:port`. */
  readonly byKey: ReadonlyMap<string, CompiledAllowRule>;
  /** By canonical host: only to report a near miss (the host is named with another scheme or port). */
  readonly byHost: ReadonlyMap<string, readonly CompiledAllowRule[]>;
  /** The public object of this copy of the package (the safe fetch reads it from the dispatcher). */
  readonly source: AllowRules;
}
