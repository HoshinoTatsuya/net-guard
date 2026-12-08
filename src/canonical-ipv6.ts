/** `[2001:DB8::1]` -> `[2001:db8::1]` (WHATWG URL); the address is already parsed by parseIpv6. */
export function canonicalIpv6(address: string): string {
  try {
    return new URL(`http://[${address}]/`).hostname;
  } catch {
    return `[${address.toLowerCase()}]`;
  }
}
