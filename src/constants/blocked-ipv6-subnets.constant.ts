/**
 * IPv6 ranges requests never go to.
 *
 * `::ffff:0:0/96` (IPv4-mapped) and `64:ff9b::/96` (NAT64) are not here: they
 * carry an IPv4 inside, and the decision is made by it. Measured: libcurl connects
 * to `[::ffff:127.0.0.1]` and delivers the request to loopback.
 */
export const BLOCKED_IPV6_SUBNETS: readonly string[] = Object.freeze([
  '::/96', // unspecified, loopback and the deprecated IPv4-compatible
  '::ffff:0:0:0/96', // IPv4-translated (SIIT)
  '64:ff9b:1::/48', // local-use NAT64
  '100::/64', // discard
  '2001::/23', // IETF protocol assignments, including Teredo
  '2001:db8::/32', // documentation
  '2002::/16', // 6to4: an arbitrary IPv4 inside
  '3fff::/20', // documentation (RFC 9637)
  '5f00::/16', // SRv6 SID (RFC 9602): segment addresses inside a network, not sites
  'fc00::/7', // unique local
  'fe80::/10', // link-local
  'fec0::/10', // site-local
  'ff00::/8', // multicast
]);
