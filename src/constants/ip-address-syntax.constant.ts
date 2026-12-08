/** Address and host syntax for the public address check. */
export const IP_ADDRESS_SYNTAX = {
  /** IPv4 in dotted decimal notation: four octets. */
  // An octet without leading zeros: libcurl and inet_aton read `012` as OCTAL
  // (10), and Number() as decimal (12). Such a form is unparseable, that is
  // forbidden, not "public 12.0.0.1" (external audit 13.11.2026).
  ipv4Text: /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/,
  /** An IPv6 group: one to four hexadecimal digits. */
  ipv6Group: /^[0-9a-fA-F]{1,4}$/,
  /** These characters never occur in a target host; libcurl would parse them as userinfo or a path. */
  forbiddenHostChars: /[/?#@\\\s]/,
  /** A port after the host: `:8080` (the range is checked separately). */
  portSuffix: /^:(\d{1,5})$/,
  /** A standalone port: decimal digits only. */
  port: /^\d{1,5}$/,
  /**
   * A subnet in the settings: exactly `address/prefix`, the prefix is decimal digits.
   * `Number()` would read `''` as 0 (`10.0.0.0/` means "forbid everything"), `0x8` and
   * `8e0` as 8; an extra `/…` used to be cut off silently (external audit 14.11.2026).
   */
  subnet: /^([^/]*)\/(\d{1,3})$/,
  /** An IPv6 zone (`fe80::1%eth0`, `%25eth0` in a URL): an interface name or its index. */
  ipv6Zone: /^[0-9A-Za-z._~-]{1,64}$/,
  /** RFC 6874: the `%` before a zone inside URL brackets is encoded as `%25`. */
  ipv6ZoneUrlEncoding: /^25/,
  /** A URL scheme with the colon (`https:`), RFC 3986. */
  urlScheme: /^[a-z][a-z0-9+.-]*:$/,
  /** IPv6 in URL brackets: `[::1]` -> `::1`. */
  brackets: /^\[(.*)\]$/,
  /** A name zone from the settings after conversion to ASCII: dot-separated labels. */
  nameSuffix: /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/,
  /** Trailing dots of a name: `models.internal.` is the same FQDN as `models.internal`. */
  trailingDots: /\.+$/,
  /** One trailing dot of a name as written in an allow rule (`models.internal.`); two are a typo. */
  singleTrailingDot: /\.$/,
} as const;
