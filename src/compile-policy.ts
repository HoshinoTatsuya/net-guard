import { domainToASCII } from 'node:url';

import { BLOCKED_IPV4_SUBNETS } from './constants/blocked-ipv4-subnets.constant';
import { BLOCKED_IPV6_SUBNETS } from './constants/blocked-ipv6-subnets.constant';
import { BLOCKED_NAME_SUFFIXES } from './constants/blocked-name-suffixes.constant';
import { GLOBAL_UNICAST_IPV6 } from './constants/global-unicast-ipv6.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import { IPV6_EMBEDDED_IPV4 } from './constants/ipv6-embedded-ipv4.constant';
import { parseIpv4 } from './parse-ipv4';
import { parseIpv6 } from './parse-ipv6';
import { parseSubnet } from './parse-subnet';
import { policyStringList } from './policy-string-list';
import type { NetGuardPolicy } from './types/net-guard-policy.type';

/** The policy in parsed form: subnets as bytes, name zones in ASCII. */
export interface CompiledPolicy {
  readonly ipv4: ReadonlyArray<readonly [Uint8Array, number]>;
  readonly ipv6: ReadonlyArray<readonly [Uint8Array, number]>;
  /** Built-in name zones. */
  readonly nameSuffixes: readonly string[];
  /** Zones from the settings, separately: their rejection reason is different. */
  readonly extraNameSuffixes: readonly string[];
  /** `/96` prefixes inside which the embedded IPv4 decides: the well-known NAT64 and NSPs from the settings. */
  readonly nat64: ReadonlyArray<readonly [Uint8Array, number]>;
  /** Global unicast: IPv6 outside it is not public. */
  readonly globalUnicast: readonly [Uint8Array, number];
  /** The subnets from the settings alone (they are in `ipv4`/`ipv6` too): an allow rule must not overlap them. */
  readonly extraSubnets: ReadonlyArray<readonly [Uint8Array, number]>;
  /** The settings' entries as written, index for index with `extraSubnets` and `extraNameSuffixes`: for error messages. */
  readonly written: {
    readonly subnets: readonly string[];
    readonly nameSuffixes: readonly string[];
  };
}

/** The NAT64 prefix length at which the IPv4 is the last four bytes (RFC 6052). */
const NAT64_PREFIX_LENGTH = 96;

const LEADING_DOTS = /^\.+/;
const TRAILING_DOTS = /\.+$/;

/**
 * The built-in lists are parsed at module load: a typo in a subnet crashes
 * the import instead of silently opening a range.
 */
const BUILT_IN: CompiledPolicy = Object.freeze({
  ipv4: Object.freeze(BLOCKED_IPV4_SUBNETS.map((subnet) => parseSubnet(subnet, parseIpv4))),
  ipv6: Object.freeze(BLOCKED_IPV6_SUBNETS.map((subnet) => parseSubnet(subnet, parseIpv6))),
  nameSuffixes: BLOCKED_NAME_SUFFIXES,
  extraNameSuffixes: Object.freeze([]),
  nat64: Object.freeze([IPV6_EMBEDDED_IPV4.nat64]),
  globalUnicast: parseSubnet(GLOBAL_UNICAST_IPV6, parseIpv6),
  extraSubnets: Object.freeze([]),
  written: Object.freeze({ subnets: Object.freeze([]), nameSuffixes: Object.freeze([]) }),
});

/** An NSP from the settings: exactly `/96`, otherwise an exception: with another length the IPv4 is not at the end of the address. */
function parseNat64Prefix(raw: string): readonly [Uint8Array, number] {
  const prefix = parseSubnet(raw.trim(), parseIpv6);
  if (prefix[1] !== NAT64_PREFIX_LENGTH) {
    throw new Error(
      `NAT64 prefix "${raw}": only /${NAT64_PREFIX_LENGTH} is supported: with another length the IPv4 ` +
        'lies inside the address per RFC 6052, and judging it by the last bytes would be a mistake',
    );
  }
  return prefix;
}

/** `.Corp.Example.` -> `corp.example`, `bücher.example` -> `xn--bcher-kva.example`; otherwise an exception. */
function normalizeSuffix(raw: string): string {
  const ascii = domainToASCII(raw.trim().replace(LEADING_DOTS, '').replace(TRAILING_DOTS, ''));
  if (!IP_ADDRESS_SYNTAX.nameSuffix.test(ascii)) {
    throw new Error(
      `Invalid name zone in the blocked list: "${raw}" (expected like corp.example, without *)`,
    );
  }
  return ascii;
}

/**
 * The built-in policy plus additional prohibitions. Parsed on every
 * call with settings (there are few of them, and a cache keyed by the settings object would not see
 * an edit of the array after the first call); `createGuardedLookup` parses once.
 */
export function compilePolicy(policy: NetGuardPolicy | undefined): CompiledPolicy {
  const subnets = policyStringList('extraBlockedSubnets', policy?.extraBlockedSubnets);
  const suffixes = policyStringList('extraBlockedNameSuffixes', policy?.extraBlockedNameSuffixes);
  const nat64 = policyStringList('extraNat64Prefixes', policy?.extraNat64Prefixes);
  if (subnets.length === 0 && suffixes.length === 0 && nat64.length === 0) {
    return BUILT_IN;
  }
  const ipv4 = [...BUILT_IN.ipv4];
  const ipv6 = [...BUILT_IN.ipv6];
  const extraSubnets: Array<readonly [Uint8Array, number]> = [];
  for (const raw of subnets) {
    const subnet = raw.trim();
    const parsed = subnet.includes(':') ? parseSubnet(subnet, parseIpv6) : parseSubnet(subnet, parseIpv4);
    (subnet.includes(':') ? ipv6 : ipv4).push(parsed);
    extraSubnets.push(parsed);
  }
  return {
    ipv4,
    ipv6,
    nameSuffixes: BUILT_IN.nameSuffixes,
    extraNameSuffixes: suffixes.map(normalizeSuffix),
    nat64: [...BUILT_IN.nat64, ...nat64.map(parseNat64Prefix)],
    globalUnicast: BUILT_IN.globalUnicast,
    extraSubnets,
    written: { subnets, nameSuffixes: suffixes },
  };
}
