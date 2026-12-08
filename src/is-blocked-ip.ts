import type { CompiledPolicy } from './compile-policy';
import { compilePolicy } from './compile-policy';
import { CHECK_ONLY } from './constants/check-only.constant';
import { IP_ADDRESS } from './constants/ip-address.constant';
import { IPV6_EMBEDDED_IPV4 } from './constants/ipv6-embedded-ipv4.constant';
import { inSubnet } from './in-subnet';
import { parseIpv4 } from './parse-ipv4';
import { parseIpv6 } from './parse-ipv6';
import { refuseAllowOption } from './refuse-allow-option';
import type { NetGuardPolicy } from './types/net-guard-policy.type';

const BRACKETS = /^\[(.*)\]$/;

/** The same as `isBlockedIp`, over an already parsed policy (without re-parsing on recursion). */
export function isBlockedAddress(address: string, policy: CompiledPolicy): boolean {
  const text = (address ?? '').trim().replace(BRACKETS, '$1');

  // A zone (fe80::1%eth0, ff02::1%eth0) occurs only on scoped
  // addresses, link-local and multicast, which are forbidden without it too. A zone on a
  // global address is a non-standard form: also a rejection. So the answer for an address with
  // a zone is always "forbidden"; `nonPublicHostReason` classifies the address without the zone (for the rejection
  // reason).
  if (text.includes('%')) {
    return true;
  }

  const v4 = parseIpv4(text);
  if (v4) {
    return policy.ipv4.some((subnet) => inSubnet(v4, subnet));
  }

  const v6 = parseIpv6(text);
  if (!v6) {
    return true;
  }

  // The built-in IPv6 subnets do not overlap with the embedded-IPv4 prefixes,
  // so the order does not matter for them; but an extra subnet from the settings
  // (`::ffff:0:0/96`) must also match an address with an embedded IPv4.
  if (policy.ipv6.some((subnet) => inSubnet(v6, subnet))) {
    return true;
  }

  // Inside IPv4-mapped and NAT64 (the well-known one and NSPs from the settings) lies
  // an IPv4, and the decision is made by it. Measured: libcurl connects to
  // `[::ffff:127.0.0.1]` and delivers to loopback.
  if (inSubnet(v6, IPV6_EMBEDDED_IPV4.mapped) || policy.nat64.some((prefix) => inSubnet(v6, prefix))) {
    return isBlockedAddress(
      Array.from(v6.subarray(IP_ADDRESS.ipv6Bytes - IP_ADDRESS.ipv4Bytes)).join('.'),
      policy,
    );
  }

  // Outside global unicast it is not the internet: unallocated IANA
  // space and everything not in the lists is a rejection, not a pass.
  return !inSubnet(v6, policy.globalUnicast);
}

/**
 * The address (IPv4 or IPv6 in canonical or shortened form, with or without brackets)
 * is not public. What does not parse as an address is also treated as forbidden:
 * "could not determine" and "safe" are different answers.
 *
 * `policy`: extra subnets on top of the built-in ones (the built-in ones are never removed).
 */
export function isBlockedIp(address: string, policy?: NetGuardPolicy): boolean {
  refuseAllowOption(policy, 'isBlockedIp', CHECK_ONLY);
  return isBlockedAddress(address, compilePolicy(policy));
}
