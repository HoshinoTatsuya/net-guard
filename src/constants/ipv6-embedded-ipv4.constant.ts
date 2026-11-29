/**
 * IPv6 subnets that carry an IPv4 inside: the decision about publicity
 * is made by the embedded address (the last four bytes). Measured: libcurl
 * connects to `[::ffff:127.0.0.1]` and delivers the request to loopback.
 *
 *  - `mapped` — IPv4-mapped `::ffff:0:0/96`;
 *  - `nat64` — `64:ff9b::/96`.
 */
export const IPV6_EMBEDDED_IPV4 = {
  mapped: [new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0, 0, 0]), 96],
  nat64: [new Uint8Array([0, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 96],
} as const;
