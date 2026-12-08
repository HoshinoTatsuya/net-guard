import { inSubnet } from './in-subnet';

/** Two subnets of the same family share at least one address: one contains the other's network. */
export function subnetsOverlap(a: readonly [Uint8Array, number], b: readonly [Uint8Array, number]): boolean {
  if (a[0].length !== b[0].length) {
    return false;
  }
  return inSubnet(a[0], [b[0], Math.min(a[1], b[1])]);
}
