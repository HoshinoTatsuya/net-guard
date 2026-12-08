/**
 * A validated, frozen set of allow rules (`createAllowRules`): create it once and pass the same
 * object as `allow` to every client of the application's own calls.
 */
export interface AllowRules {
  /** The number of rules. */
  readonly size: number;
  /** The rule labels, in the order of the rules. */
  readonly labels: readonly string[];
  /**
   * The requested side only, without DNS: the label of the rule that names this URL's origin
   * (scheme, canonical host, port or the scheme's default), or null. Handy for early validation of
   * a configured URL; the connection still checks the resolved side.
   */
  match(url: string | URL): string | null;
}
