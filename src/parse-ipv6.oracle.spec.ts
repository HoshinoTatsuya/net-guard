import { BlockList, isIPv6 } from 'node:net';

import { parseIpv6 } from './parse-ipv6';

/**
 * Differential comparison of the IPv6 parser with Node's independent oracle
 * (`net.isIPv6` for what counts as an address, `BlockList` for which bytes it is) on
 * notations built by a generator with a deterministic seed: full, `::`-compressed
 * anywhere, with an embedded IPv4, and broken ones (extra groups,
 * a triple colon, two `::`, a single `:` at the edge, a long group, a bad
 * octet). A parser mutant that changes acceptance or bytes turns red here.
 */
const SEED = 0x6e67;
const CASES = 20_000;

/** mulberry32: a deterministic PRNG, a failure reproduces with the same seed. */
const random = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const next = random(SEED);
const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
const int = (max: number): number => Math.floor(next() * max);

const group = (): string => {
  const value = int(0x10000).toString(16);
  return pick([value, value.toUpperCase(), value.padStart(4, '0'), '0', '0000']);
};

const ipv4 = (): string =>
  pick([
    () => [int(256), int(256), int(256), int(256)].join('.'),
    () => `${int(400)}.${int(256)}.${int(256)}.${int(256)}`,
    () => `0${int(10)}.1.2.3`,
    () => '1.2.3',
    () => '1.2.3.4.5',
  ])();

/** An IPv6 notation: groups is how many groups are explicit, compress is where `::` is (or none), tail is an IPv4 at the end. */
function form(): string {
  const withTail = next() < 0.3;
  const total = pick([6, 7, 8, 9, 5, 3, 1]) - (withTail ? 2 : 0);
  const groups = Array.from({ length: Math.max(0, total) }, group);
  let text: string;
  if (next() < 0.6) {
    const at = int(groups.length + 1);
    text = `${groups.slice(0, at).join(':')}::${groups.slice(at).join(':')}`;
  } else {
    text = groups.join(':');
  }
  if (withTail) {
    text = text.endsWith(':') || text === '' ? `${text}${ipv4()}` : `${text}:${ipv4()}`;
  }
  return pick([
    () => text,
    () => text,
    () => text,
    () => `${text}:`,
    () => `:${text}`,
    () => text.replace('::', ':::'),
    () => `${text}::`,
    () => `::${text}`,
    () => text.replace(/:/, '::').replace(/::(?!.*::)/, '::'),
    () => `${text}:12345`,
    () => text.replace(/[0-9a-f]/i, 'g'),
  ])();
}

/** Bytes -> the full `xxxx:…:xxxx` notation for the oracle. */
const full = (bytes: Uint8Array): string =>
  Array.from({ length: 8 }, (_, i) =>
    (((bytes[2 * i] ?? 0) << 8) | (bytes[2 * i + 1] ?? 0)).toString(16),
  ).join(':');

describe('parseIpv6 against the Node oracle', () => {
  const forms = Array.from({ length: CASES }, form);

  it('the sample did not degenerate: there are valid, invalid and embedded-IPv4 ones', () => {
    const valid = forms.filter((text) => isIPv6(text));
    expect({
      valid: valid.length > CASES / 10,
      invalid: CASES - valid.length > CASES / 5,
      withTail: valid.filter((text) => text.includes('.')).length > 100,
      compressed: valid.filter((text) => text.includes('::')).length > 1_000,
    }).toEqual({ valid: true, invalid: true, withTail: true, compressed: true });
  });

  it('accepts exactly what net.isIPv6 accepts and gives the same bytes as BlockList', () => {
    const mismatches: string[] = [];
    for (const text of forms) {
      const bytes = parseIpv6(text);
      if ((bytes !== null) !== isIPv6(text)) {
        mismatches.push(`${text}: parser ${bytes !== null}, oracle ${isIPv6(text)}`);
        continue;
      }
      if (bytes !== null) {
        const exact = new BlockList();
        exact.addSubnet(full(bytes), 128, 'ipv6');
        if (!exact.check(text, 'ipv6')) {
          mismatches.push(`${text}: bytes ${full(bytes)}`);
        }
      }
    }
    expect(mismatches.slice(0, 10)).toEqual([]);
  });

  it.each([
    ['::', '0:0:0:0:0:0:0:0'],
    ['1::', '1:0:0:0:0:0:0:0'],
    ['::ffff:1.2.3.4', '0:0:0:0:0:ffff:102:304'],
    ['1:2:3:4:5:6:1.2.3.4', '1:2:3:4:5:6:102:304'],
    ['1:2:3:4:5:6:7::', '1:2:3:4:5:6:7:0'],
  ])('boundary %s -> %s', (text, expected) => {
    const bytes = parseIpv6(text);
    expect(bytes === null ? null : full(bytes)).toBe(expected);
  });

  it.each([
    '1:2:3:4:5:6:7:8:9',
    '1:2:3:4:5:6:7:8::',
    '1::2::3',
    ':1:2:3:4:5:6:7',
    '1:2:3:4:5:6:7:',
    '1:2:3:4:5:6:7:1.2.3.4',
    '::12345',
    '::ffff:300.1.1.1',
    '',
  ])('not an address: %p', (text) => {
    expect(parseIpv6(text)).toBeNull();
  });
});
