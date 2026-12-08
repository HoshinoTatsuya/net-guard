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
  /** Control characters are refused in a label: it goes into logs and metric labels. */
  labelControlChars: /\p{Cc}/u,
  /** An origin: scheme, `//`, authority, then at most `/`. */
  origin: /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)(.*)$/s,
  /** IPv4 ranges a rule may not contain: unspecified, broadcast, multicast. */
  ipv4Meaningless: ['0.0.0.0/8', '255.255.255.255/32', '224.0.0.0/4'],
  /** IPv6 ranges a rule may not contain: unspecified, multicast, link-local (meaningless without a zone). */
  ipv6Meaningless: ['::/128', 'ff00::/8', 'fe80::/10'],
  /** IPv6 forms of an IPv4 (mapped, the well-known NAT64): a rule writes the IPv4 itself. */
  ipv6EmbeddingIpv4: ['::ffff:0:0/96', '64:ff9b::/96'],
} as const;

deepFreeze(ALLOW_RULE_LIMITS);
