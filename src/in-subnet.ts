import { IP_ADDRESS } from './constants/ip-address.constant';

/** The address lies in the subnet: the first `prefix` bits match. */
export function inSubnet(bytes: Uint8Array, [network, prefix]: readonly [Uint8Array, number]): boolean {
  for (let bit = 0; bit < prefix; bit++) {
    const byte = bit >> IP_ADDRESS.bitToByteShift;
    const mask = IP_ADDRESS.highBit >> (bit % IP_ADDRESS.bitsPerByte);
    // A byte beyond the address is 0, as with a bitwise operator on undefined.
    if (((bytes[byte] ?? 0) & mask) !== ((network[byte] ?? 0) & mask)) {
      return false;
    }
  }

  return true;
}
