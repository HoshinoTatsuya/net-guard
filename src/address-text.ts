import { canonicalIpv6 } from './canonical-ipv6';
import { IP_ADDRESS } from './constants/ip-address.constant';

/** Address bytes -> text: `10.20.0.0`, or IPv6 as WHATWG URL writes it, without brackets (`fd00::5`). */
export function addressText(bytes: Uint8Array): string {
  if (bytes.length === IP_ADDRESS.ipv4Bytes) {
    return Array.from(bytes).join('.');
  }
  const groups: string[] = [];
  for (let index = 0; index < bytes.length; index += IP_ADDRESS.ipv6GroupBytes) {
    const group = ((bytes[index] ?? 0) << IP_ADDRESS.bitsPerByte) | (bytes[index + 1] ?? 0);
    groups.push(group.toString(IP_ADDRESS.ipv6GroupRadix));
  }
  return canonicalIpv6(groups.join(':')).slice(1, -1);
}
