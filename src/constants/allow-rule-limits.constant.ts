import { deepFreeze } from '../deep-freeze';

/**
 * What an allow rule may not say. A rule never widens beyond what it names: a range with an address
 * it cannot mean is a construction error, not a silently wider allowance.
 */
export const ALLOW_RULE_LIMITS = {
  /** The keys of a rule; anything else is a typo (`adresses`) and an exception. */
  keys: ['origin', 'addresses', 'label'],
  /** The schemes of an origin: what the connect layer sees is plain TCP or TLS. */
  schemes: ['http:', 'https:'],
  /** The longest label. */
  labelMaxLength: 64,
  /**
   * Characters refused in a label: it goes into logs, error messages and metric labels. Control and
   * format characters (bidi overrides such as U+202E, zero-width joiners), line and paragraph
   * separators, private-use, unassigned code points and lone surrogates.
   */
  labelControlChars: /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Cs}]/u,
  /** An origin: scheme, `//`, authority, then at most `/`. */
  origin: /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)(.*)$/s,
  /**
   * Characters an origin is never written with: whitespace, control and format characters (WHATWG
   * URL would trim or drop them). `%` is refused separately, after the zone check: percent-encoding
   * would be decoded, and a rule is exact text.
   */
  originForbiddenChars: /[\s\p{Cc}\p{Cf}]/u,
  /** A port as written: decimal, without leading zeros (`:080` is a typo). */
  portText: /^[1-9]\d{0,4}$/,
  /** A CIDR prefix length as written: decimal, without leading zeros (`/032` is a typo). */
  prefixText: /^(0|[1-9]\d{0,2})$/,
  /** IPv4 ranges a rule may not contain: unspecified, broadcast, multicast. */
  ipv4Meaningless: ['0.0.0.0/8', '255.255.255.255/32', '224.0.0.0/4'],
  /** IPv6 ranges a rule may not contain: unspecified, multicast, link-local (meaningless without a zone). */
  ipv6Meaningless: ['::/128', 'ff00::/8', 'fe80::/10'],
  /**
   * IPv6 ranges that carry an IPv4 inside: a rule writes the IPv4 itself, and a range may not
   * overlap them (an address there means "this IPv4 behind a translator or tunnel", and the cloud
   * metadata IPv4 can be spelled in each of them).
   */
  ipv6EmbeddingIpv4: [
    { range: '::ffff:0:0/96', name: 'IPv4-mapped' },
    { range: '::ffff:0:0:0/96', name: 'IPv4-translated (SIIT)' },
    { range: '64:ff9b::/96', name: 'well-known NAT64' },
    { range: '64:ff9b:1::/48', name: 'local-use NAT64 (RFC 8215)' },
    { range: '2002::/16', name: '6to4' },
    { range: '2001::/32', name: 'Teredo' },
    { range: '::/96', name: 'IPv4-compatible (deprecated)' },
  ],
  /** The one address inside an IPv4-carrying range that a rule may name: `::1`, IPv6 loopback. */
  ipv6EmbeddingException: '::1/128',
} as const;

deepFreeze(ALLOW_RULE_LIMITS);
