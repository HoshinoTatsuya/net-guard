import { BlockList } from 'node:net';

import { BLOCKED_IPV4_SUBNETS } from './constants/blocked-ipv4-subnets.constant';
import { BLOCKED_IPV6_SUBNETS } from './constants/blocked-ipv6-subnets.constant';
import { isBlockedIp } from './is-blocked-ip';

/**
 * An independent oracle: `node:net` BlockList over the same lists. The package decides
 * with its own parser; this checks that its own parser does not diverge from the oracle on
 * random addresses, including addresses at the very edges of the ranges.
 *
 * The oracle decides embedded IPv4 (mapped, NAT64) differently by construction, so
 * these prefixes are checked by separate explicit cases in public-destination.spec.
 */
const oracle = new BlockList();
for (const subnet of BLOCKED_IPV4_SUBNETS) {
  const [network = '', prefix = ''] = subnet.split('/');
  oracle.addSubnet(network, Number(prefix), 'ipv4');
}
for (const subnet of BLOCKED_IPV6_SUBNETS) {
  const [network = '', prefix = ''] = subnet.split('/');
  oracle.addSubnet(network, Number(prefix), 'ipv6');
}
// Everything outside global unicast 2000::/3 is not public: the complement of it.
// A separate list and only for IPv6: BlockList applies the `::/3` rule to
// IPv4 too (through the mapped form), and all IPv4 would become "forbidden".
const outsideUnicast = new BlockList();
for (const [network, prefix] of [
  ['::', 3],
  ['4000::', 2],
  ['8000::', 1],
] as const) {
  outsideUnicast.addSubnet(network, prefix, 'ipv6');
}

/** A deterministic generator: a failure reproduces with the same seed. */
const random = (() => {
  let state = 0x9e3779b9;
  return (): number => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
})();
const byte = (): number => Math.floor(random() * 256);
const SAMPLES = 20_000;
const BOUNDARY_OFFSETS = [-1, 0, 1] as const;

const ipv4ToInt = (text: string): number =>
  text.split('.').reduce((acc, octet) => acc * 256 + Number(octet), 0);
const intToIpv4 = (value: number): string =>
  [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join('.');

describe('isBlockedIp matches BlockList', () => {
  it('on random IPv4', () => {
    const mismatches: string[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      const address = [byte(), byte(), byte(), byte()].join('.');
      if (isBlockedIp(address) !== oracle.check(address, 'ipv4')) {
        mismatches.push(address);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('on the edges of every IPv4 subnet (first, last and neighbouring addresses)', () => {
    const cases: string[] = [];
    for (const subnet of BLOCKED_IPV4_SUBNETS) {
      const [network = '', prefixText = ''] = subnet.split('/');
      const start = ipv4ToInt(network);
      const end = start + 2 ** (32 - Number(prefixText)) - 1;
      for (const edge of [start, end]) {
        for (const offset of BOUNDARY_OFFSETS) {
          const value = edge + offset;
          if (value >= 0 && value <= 0xffff_ffff) {
            cases.push(intToIpv4(value));
          }
        }
      }
    }
    // The sample did not degenerate: six addresses per subnet, minus the edges of the space.
    expect(cases.length).toBeGreaterThan(BLOCKED_IPV4_SUBNETS.length * 4);
    const mismatches = cases.filter((address) => isBlockedIp(address) !== oracle.check(address, 'ipv4'));
    expect(mismatches).toEqual([]);
  });

  it('on random IPv6 outside the prefixes with an embedded IPv4', () => {
    const mismatches: string[] = [];
    let compared = 0;
    for (let i = 0; i < SAMPLES; i++) {
      // Half from the blocked prefixes (the first bytes are fixed), half arbitrary.
      const groups = Array.from({ length: 8 }, () => ((byte() << 8) | byte()).toString(16));
      if (i % 2 === 0) {
        const pick = BLOCKED_IPV6_SUBNETS[i % BLOCKED_IPV6_SUBNETS.length] ?? '::/96';
        const [network = ''] = pick.split('/');
        const head = network.split('::')[0]?.split(':').filter(Boolean) ?? [];
        head.forEach((group, k) => {
          groups[k] = group;
        });
      }
      const address = groups.join(':');
      const embedded = address.startsWith('0:0:0:0:0:ffff:') || address.startsWith('64:ff9b:0:0:0:0:');
      if (embedded) {
        continue;
      }
      compared++;
      if (isBlockedIp(address) !== (oracle.check(address, 'ipv6') || outsideUnicast.check(address, 'ipv6'))) {
        mismatches.push(address);
      }
    }
    expect(compared).toBeGreaterThan(SAMPLES * 0.9);
    expect(mismatches).toEqual([]);
  });
});
