/**
 * One exact allowance: an origin and, for a name, the addresses it may resolve to. Both sides are
 * checked at connect time on the DNS answer the socket uses: an allowed name pointed at another
 * address is refused, and another name pointed at an allowed address is not admitted by the rule.
 */
export interface AllowRule {
  /**
   * `scheme://host[:port]`: `http` or `https` (plain TCP or TLS; `ws`/`wss` connect through the same
   * clients and match the same rules), no userinfo, path, query or fragment. The host is one name
   * (no wildcards) or one canonical address literal (`10.0.0.5`, `[fd00::5]`; never `0.0.0.0` or
   * `[::]`, which connect to loopback). Exact text: no whitespace, control characters or
   * percent-encoding. Without a port it is the scheme's default.
   */
  readonly origin: string;
  /**
   * Name origins only, required and non-empty: IPs or CIDRs (`10.20.0.7`, `10.20.0.0/24`,
   * `fd00:7::/64`), written canonically, that EVERY address of the DNS answer must lie in. Literal
   * origins: omit it, the literal is the address. Plain strings in a plain array: getters are refused.
   */
  readonly addresses?: readonly string[];
  /**
   * Shown in events, errors and `netGuardStats().allowed` (a process-wide counter: rule sets with the
   * same label share it); default: the canonical origin. Up to 64 characters, no control or invisible
   * formatting characters.
   */
  readonly label?: string;
}
