import { IP_ADDRESS } from './constants/ip-address.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';

/** A subnet `address/prefix` -> network bytes and prefix length; a typo is an exception. */
export function parseSubnet(
  subnet: string,
  parse: (text: string) => Uint8Array | null,
): [Uint8Array, number] {
  // The whole form: `10.0.0.0/8/extra` and `10.0.0.0/` are typos, not `/8` and `/0`.
  const match = IP_ADDRESS_SYNTAX.subnet.exec(subnet);
  // A subnet without an address (`/8`) does not parse and crashes the load below.
  const bytes = match === null ? null : parse(match[1] ?? '');
  const prefix = Number(match?.[2]);
  if (!bytes || !Number.isInteger(prefix) || prefix < 0 || prefix > bytes.length * IP_ADDRESS.bitsPerByte) {
    // A typo in the list must crash the module load instead of silently opening a range
    throw new Error(`Invalid subnet in the blocked list: ${subnet}`);
  }

  return [bytes, prefix];
}
