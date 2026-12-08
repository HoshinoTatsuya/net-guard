import { allowRuleKey } from './allow-rule-key';
import { canonicalTarget } from './canonical-target';
import type { CompiledAllowRule } from './types/compiled-allow-rule.type';
import type { CompiledAllowRules } from './types/compiled-allow-rules.type';

/**
 * The rule naming exactly this origin: the scheme, the host after the same canonicalization rules
 * went through, and the port (empty means `defaultPort`). A map lookup, no DNS.
 */
export function findAllowRule(
  byKey: CompiledAllowRules['byKey'] | undefined,
  scheme: string,
  host: string,
  port: number | string | null | undefined,
  defaultPort: number,
): CompiledAllowRule | undefined {
  if (byKey === undefined) {
    return undefined;
  }
  const target = canonicalTarget(host);
  if (target === null) {
    return undefined;
  }
  const number = port === undefined || port === null || port === '' ? defaultPort : Number(port);
  return byKey.get(allowRuleKey(scheme, target.text, number));
}
