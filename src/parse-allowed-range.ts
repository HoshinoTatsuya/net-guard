import { addressText } from './address-text';
import { canonicalIpv6 } from './canonical-ipv6';
import { ALLOW_RULE_LIMITS } from './constants/allow-rule-limits.constant';
import { CLOUD_METADATA_ENDPOINTS } from './constants/cloud-metadata-endpoints.constant';
import { IP_ADDRESS } from './constants/ip-address.constant';
import { inSubnet } from './in-subnet';
import { parseIpv4 } from './parse-ipv4';
import { parseIpv6 } from './parse-ipv6';
import { parseSubnet } from './parse-subnet';
import { subnetsOverlap } from './subnets-overlap';
import type { AllowedRange } from './types/allowed-range.type';
import { valueText } from './value-text';

/**
 * One entry of a rule's `addresses`, or the address of a literal origin: a bare IP (`10.20.0.7` =
 * /32, `fd00::7` = /128) or a CIDR with zero host bits, written canonically (`::1`, not
 * `::0.0.0.1`; `/32`, not `/032`): a rule reads as what it admits. Throws (the caller adds which
 * rule) on: a typo; prefix 0; host bits set; a range that contains an address it cannot mean
 * (unspecified, broadcast, multicast, IPv6 link-local); a range overlapping an IPv6 form that
 * carries an IPv4 (mapped, SIIT, NAT64 well-known and local-use, 6to4, Teredo, IPv4-compatible;
 * `::1` alone is allowed); a range that contains a cloud metadata address without being exactly
 * that address. Metadata can be allowed, but never by accident.
 */
export function parseAllowedRange(entry: unknown): AllowedRange {
  if (typeof entry !== 'string') {
    throw new Error(`address ${valueText(entry)} is not a string`);
  }
  if (entry !== entry.trim() || entry.includes('[') || entry.includes('%')) {
    throw new Error(`address "${entry}": write a bare IP or CIDR, without spaces, brackets or a zone`);
  }
  const family: 4 | 6 = entry.includes(':') ? 6 : 4;
  const parse = family === 4 ? parseIpv4 : parseIpv6;
  const full = (family === 4 ? IP_ADDRESS.ipv4Bytes : IP_ADDRESS.ipv6Bytes) * IP_ADDRESS.bitsPerByte;
  const slash = entry.indexOf('/');
  const addressPart = slash < 0 ? entry : entry.slice(0, slash);
  const prefixPart = slash < 0 ? null : entry.slice(slash + 1);
  let subnet: [Uint8Array, number];
  if (prefixPart !== null) {
    try {
      subnet = parseSubnet(entry, parse);
    } catch {
      throw new Error(`address "${entry}" is not an IP or a CIDR`);
    }
    if (!ALLOW_RULE_LIMITS.prefixText.test(prefixPart)) {
      throw new Error(`address "${entry}": write the prefix length without leading zeros, as /${subnet[1]}`);
    }
  } else {
    const bytes = parse(entry);
    if (bytes === null) {
      throw new Error(`address "${entry}" is not an IP or a CIDR`);
    }
    subnet = [bytes, full];
  }
  const [bytes, prefix] = subnet;
  if (prefix === 0) {
    throw new Error(`address "${entry}": prefix length 0 admits every address; name the addresses`);
  }
  const network = bytes.map((byte, index) => {
    const bits = Math.min(Math.max(prefix - index * IP_ADDRESS.bitsPerByte, 0), IP_ADDRESS.bitsPerByte);
    return byte & ((IP_ADDRESS.byteMask << (IP_ADDRESS.bitsPerByte - bits)) & IP_ADDRESS.byteMask);
  });
  if (network.some((byte, index) => byte !== bytes[index])) {
    throw new Error(
      `address "${entry}" has host bits set: did you mean ${addressText(network)}/${prefix} or ${addressText(bytes)}/${full}?`,
    );
  }
  const range: readonly [Uint8Array, number] = [network, prefix];
  const meaningless = family === 4 ? ALLOW_RULE_LIMITS.ipv4Meaningless : ALLOW_RULE_LIMITS.ipv6Meaningless;
  for (const forbidden of meaningless) {
    if (subnetsOverlap(range, parseSubnet(forbidden, parse))) {
      throw new Error(
        `address "${entry}" contains ${forbidden}, which is not a destination (unspecified, broadcast, multicast or link-local)`,
      );
    }
  }
  if (family === 6) {
    const exception = parseSubnet(ALLOW_RULE_LIMITS.ipv6EmbeddingException, parseIpv6);
    const isException = prefix === exception[1] && inSubnet(network, exception);
    for (const embedding of ALLOW_RULE_LIMITS.ipv6EmbeddingIpv4) {
      if (!isException && subnetsOverlap(range, parseSubnet(embedding.range, parseIpv6))) {
        throw new Error(
          `address "${entry}" overlaps ${embedding.range} (${embedding.name}), an IPv6 form of IPv4: ` +
            'write the IPv4; IPv4-mapped and NAT64 answers are matched by their IPv4',
        );
      }
    }
  }
  for (const endpoint of CLOUD_METADATA_ENDPOINTS) {
    for (const text of family === 4 ? endpoint.ipv4 : endpoint.ipv6) {
      const metadata = parse(text);
      if (metadata !== null && prefix < full && inSubnet(metadata, range)) {
        throw new Error(
          `address "${entry}" contains the cloud metadata address ${text} (${endpoint.provider}): ` +
            `if it is really meant, write it alone as ${text}/${full}`,
        );
      }
    }
  }
  const canonical = family === 4 ? addressPart : canonicalIpv6(addressPart).slice(1, -1);
  if (addressPart.toLowerCase() !== canonical) {
    throw new Error(
      `address "${entry}": write the address canonically, as ${canonical}${prefixPart === null ? '' : `/${prefix}`}`,
    );
  }
  return { family, subnet: range };
}
