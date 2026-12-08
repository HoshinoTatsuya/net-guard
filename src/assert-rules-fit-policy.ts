import { addressText } from './address-text';
import type { CompiledPolicy } from './compile-policy';
import { subnetsOverlap } from './subnets-overlap';
import type { CompiledAllowRules } from './types/compiled-allow-rules.type';

/**
 * A rule that the same client's settings also forbid is an exception at creation: the consumer said
 * both "never" (`extraBlockedSubnets`, `extraBlockedNameSuffixes`) and "yes" for the same thing, and
 * any precedence would be a guess. A rule address inside one of the settings' NAT64 prefixes is an
 * exception too: such answers are matched by their IPv4, so the rule must name the IPv4.
 */
export function assertRulesFitPolicy(rules: CompiledAllowRules, policy: CompiledPolicy, where: string): void {
  for (const rule of rules.rules) {
    const named = `${where}: allow rule #${rule.index} ("${rule.label}")`;
    const zone = policy.extraNameSuffixes.find(
      (suffix) => rule.host === suffix || rule.host.endsWith(`.${suffix}`),
    );
    if (zone !== undefined) {
      throw new Error(
        `${named} names ${rule.host}, which extraBlockedNameSuffixes forbids (.${zone}): remove one of the two`,
      );
    }
    for (const range of rule.ranges) {
      const blocked = policy.extraSubnets.find((subnet) => subnetsOverlap(range.subnet, subnet));
      if (blocked !== undefined) {
        throw new Error(
          `${named}: ${addressText(range.subnet[0])}/${range.subnet[1]} overlaps ${addressText(blocked[0])}/${blocked[1]} of extraBlockedSubnets: remove one of the two`,
        );
      }
      const nat64 = policy.nat64.find((prefix) => subnetsOverlap(range.subnet, prefix));
      if (nat64 !== undefined) {
        throw new Error(
          `${named}: ${addressText(range.subnet[0])}/${range.subnet[1]} lies in the NAT64 prefix ${addressText(nat64[0])}/${nat64[1]}: write the IPv4`,
        );
      }
    }
  }
}
