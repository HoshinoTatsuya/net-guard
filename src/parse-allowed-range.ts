import { addressText } from './address-text';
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
 * One entry of a rule's `addresses`: a bare IP (`10.20.0.7` = /32, `fd00::7` = /128) or a CIDR with
 * zero host bits. Throws (the caller adds which rule) on: a typo; prefix 0; host bits set; a range
 * that contains an address it cannot mean (unspecified, broadcast, multicast, IPv6 link-local); an
 * IPv4-mapped or NAT64 form; a range that contains a cloud metadata address without being exactly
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
  let subnet: [Uint8Array, number];
  if (entry.includes('/')) {
    try {
      subnet = parseSubnet(entry, parse);
    } catch {
      throw new Error(`address "${entry}" is not an IP or a CIDR`);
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
  if (family === 6) {
    for (const embedding of ALLOW_RULE_LIMITS.ipv6EmbeddingIpv4) {
      if (subnetsOverlap(range, parseSubnet(embedding, parseIpv6))) {
        throw new Error(
          `address "${entry}" is an IPv6 form of IPv4 (${embedding}): write the IPv4; answers in this form are matched by their IPv4`,
        );
      }
    }
  }
  const meaningless = family === 4 ? ALLOW_RULE_LIMITS.ipv4Meaningless : ALLOW_RULE_LIMITS.ipv6Meaningless;
  for (const forbidden of meaningless) {
    if (subnetsOverlap(range, parseSubnet(forbidden, parse))) {
      throw new Error(
        `address "${entry}" contains ${forbidden}, which is not a destination (unspecified, broadcast, multicast or link-local)`,
      );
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
  return { family, subnet: range };
}
