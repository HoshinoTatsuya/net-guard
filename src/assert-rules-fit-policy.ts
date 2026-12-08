import { addressText } from './address-text';
import type { CompiledPolicy } from './compile-policy';
import { IP_ADDRESS } from './constants/ip-address.constant';
import { IPV6_EMBEDDED_IPV4 } from './constants/ipv6-embedded-ipv4.constant';
import { subnetsOverlap } from './subnets-overlap';
import type { CompiledAllowRules } from './types/compiled-allow-rules.type';

/**
 * A rule that the same client's settings also forbid is an exception at creation: the consumer said
 * both "never" (`extraBlockedSubnets`, `extraBlockedNameSuffixes`) and "yes" for the same thing, and
 * any precedence would be a guess. A rule address inside one of the settings' NAT64 prefixes is an
 * exception too: such answers are matched by their IPv4, so the rule must name the IPv4.
 *
 * A rule admits an IPv4-mapped or NAT64 answer by its IPv4, so an extra subnet written in one of
 * those IPv6 forms (`::ffff:10.0.0.0/120`) is compared with the rule's IPv4 ranges as the IPv4 it
 * carries (`10.0.0.0/24`), not byte by byte.
 */
export function assertRulesFitPolicy(rules: CompiledAllowRules, policy: CompiledPolicy, where: string): void {
  // Each extra subnet with the form it is compared in: itself, plus its IPv4 when it lies in an
  // IPv4-carrying prefix the policy unmaps (mapped, NAT64 well-known and from the settings).
  const carriers = [IPV6_EMBEDDED_IPV4.mapped, ...policy.nat64];
  const extraSubnets: Array<readonly [readonly [Uint8Array, number], number]> = [];
  for (const [entry, subnet] of policy.extraSubnets.entries()) {
    extraSubnets.push([subnet, entry]);
    for (const carrier of carriers) {
      if (!subnetsOverlap(subnet, carrier)) {
        continue;
      }
      // Inside the carrier: the IPv4 bits it fixes. Containing the carrier: every IPv4.
      const inner = subnet[1] >= carrier[1];
      const ipv4 = inner
        ? subnet[0].slice(IP_ADDRESS.ipv6Bytes - IP_ADDRESS.ipv4Bytes)
        : new Uint8Array(IP_ADDRESS.ipv4Bytes);
      extraSubnets.push([[ipv4, inner ? subnet[1] - carrier[1] : 0], entry]);
    }
  }
  // The precedence, said in every message: a rule overrides the built-in lists (that is what it is
  // for), never the same client's own extraBlocked* settings, which are the operator's explicit "never".
  const precedence =
    "an allow rule overrides the built-in lists, never the same client's extraBlocked* settings: " +
    'remove the rule, or narrow the entry so that it does not cover the rule';
  for (const rule of rules.rules) {
    const named = `${where}: allow rule #${rule.index} ("${rule.label}")`;
    const zone = policy.extraNameSuffixes.findIndex(
      (suffix) => rule.host === suffix || rule.host.endsWith(`.${suffix}`),
    );
    if (zone >= 0) {
      throw new Error(
        `${named} names ${rule.host}, which the extraBlockedNameSuffixes entry ${JSON.stringify(policy.written.nameSuffixes[zone])} ` +
          `forbids (.${policy.extraNameSuffixes[zone]}); ${precedence}`,
      );
    }
    for (const range of rule.ranges) {
      const entry = extraSubnets.find(([subnet]) => subnetsOverlap(range.subnet, subnet))?.[1];
      if (entry !== undefined) {
        const blocked = policy.extraSubnets[entry] as readonly [Uint8Array, number];
        throw new Error(
          `${named}: ${addressText(range.subnet[0])}/${range.subnet[1]} overlaps the extraBlockedSubnets entry ` +
            `${JSON.stringify(policy.written.subnets[entry])} (${addressText(blocked[0])}/${blocked[1]}); ${precedence}`,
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
