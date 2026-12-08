/** One entry of a rule's `addresses`, parsed: the family, the network bytes and the prefix length. */
export interface AllowedRange {
  readonly family: 4 | 6;
  readonly subnet: readonly [Uint8Array, number];
}
