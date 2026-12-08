/**
 * A host brought into the one form the guard compares and connects by (`canonicalizeHost`).
 * No policy is applied: an internal zone or a non-public literal is still a `name` or a `literal`.
 */
export type CanonicalHost =
  /** Empty, forbidden characters (`/?#@\` and whitespace), or a form that does not parse. */
  | { readonly kind: 'invalid'; readonly failure: 'empty' | 'chars' | 'parse' }
  /** The host carries a port the port mode refuses. */
  | { readonly kind: 'port'; readonly port: string }
  /** An IPv6 literal with a zone: `hostname` is the canonical address without the zone. */
  | {
      readonly kind: 'zone';
      readonly hostname: string;
      readonly address: string;
      readonly zone: string;
    }
  /** An address literal: `hostname` as WHATWG URL writes it (IPv6 in brackets), `address` without brackets. */
  | {
      readonly kind: 'literal';
      readonly hostname: string;
      readonly address: string;
    }
  /**
   * A name: `hostname` as WHATWG URL writes it (lower case, punycode, a trailing dot kept),
   * `name` the same without trailing dots: the form names are compared in.
   */
  | { readonly kind: 'name'; readonly hostname: string; readonly name: string };
