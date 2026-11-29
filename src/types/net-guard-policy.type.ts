import type { DnsResolverKind } from './dns-resolver-kind.type';

/**
 * Additional prohibitions ON TOP of the built-in lists: the built-in ones are never
 * replaced: a setting can only narrow, never open.
 *
 * A typo (a subnet without a prefix, a prefix beyond the address length, a zone with `*` or
 * an empty one) is an exception on the call, not a silently skipped prohibition.
 */
export interface NetGuardPolicy {
  /** Subnets in CIDR notation, IPv4 and IPv6 mixed: `10.200.0.0/16`, `2a02:6b8:c00::/40`. */
  readonly extraBlockedSubnets?: readonly string[];
  /** Name zones: `corp.example` forbids `corp.example` and `*.corp.example`. Unicode is converted to punycode. */
  readonly extraBlockedNameSuffixes?: readonly string[];
  /**
   * NAT64 network-specific prefixes (NSP) of the network, exactly `/96`: an address inside such a
   * prefix is judged by the embedded IPv4 (the last four bytes), like
   * the well-known `64:ff9b::/96`. Without this, in an IPv6-only cluster
   * `NSP::a9fe:a9fe` (169.254.169.254) passed as public. Only narrows:
   * a prefix inside a forbidden range stays forbidden.
   */
  readonly extraNat64Prefixes?: readonly string[];
}

/** Host check settings. */
export interface NonPublicHostOptions extends NetGuardPolicy {
  /**
   * `true`: the host may carry a port (`example.com:8080`, `10.0.0.1:80`,
   * `[::1]:443`), it is stripped before the check.
   *
   * `false`: a port is forbidden in ANY form, including `[IPv6]:port`.
   *
   * Not set: the previous behaviour: a port on a name or IPv4 is a rejection, `[IPv6]:port`
   * is stripped (that is how WHATWG URL was parsed before 0.2.0). Whoever forbids the port to
   * restrict the target port sets `false` explicitly: without it the prohibition is bypassed with brackets.
   *
   * A bare IPv6 (`::1`) never carries a port: `::1:443` is an address too.
   */
  readonly allowPort?: boolean;
  /**
   * DNS wait ceiling, ms (default `NET_GUARD_DEFAULTS.lookupTimeoutMs`).
   * No answer means rejection: "could not resolve" does not mean "public".
   */
  readonly lookupTimeoutMs?: number;
  /**
   * The resolver of `nonPublicResolvedReason` when no custom `lookup` is passed:
   * `'c-ares'` (the default) or `'system'` (getaddrinfo under the shared ceiling).
   */
  readonly resolver?: DnsResolverKind;
}
