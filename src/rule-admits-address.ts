import type { CompiledPolicy } from './compile-policy';
import { IP_ADDRESS } from './constants/ip-address.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import { IPV6_EMBEDDED_IPV4 } from './constants/ipv6-embedded-ipv4.constant';
import { inSubnet } from './in-subnet';
import { parseIpv4 } from './parse-ipv4';
import { parseIpv6 } from './parse-ipv6';
import type { CompiledAllowRule } from './types/compiled-allow-rule.type';

/**
 * An address of a DNS answer lies in the rule's addresses. An IPv4-mapped or NAT64 answer (the
 * well-known prefix and the policy's `extraNat64Prefixes`) is judged by its embedded IPv4, as
 * `isBlockedAddress` judges it: a rule for 10.20.0.7 admits its DNS64 form, and a mapped form can
 * never carry in a different IPv4. A zone or an answer that does not parse is outside.
 */
export function ruleAdmitsAddress(
  rule: CompiledAllowRule,
  address: string,
  nat64: CompiledPolicy['nat64'],
): boolean {
  const text = (address ?? '').trim().replace(IP_ADDRESS_SYNTAX.brackets, '$1');
  if (text.includes('%')) {
    return false;
  }
  let bytes = parseIpv4(text);
  if (bytes === null) {
    const v6 = parseIpv6(text);
    if (v6 === null) {
      return false;
    }
    const embedded = inSubnet(v6, IPV6_EMBEDDED_IPV4.mapped) || nat64.some((prefix) => inSubnet(v6, prefix));
    bytes = embedded ? v6.slice(IP_ADDRESS.ipv6Bytes - IP_ADDRESS.ipv4Bytes) : v6;
  }
  const own = bytes;
  return rule.ranges.some((range) => range.subnet[0].length === own.length && inSubnet(own, range.subnet));
}
