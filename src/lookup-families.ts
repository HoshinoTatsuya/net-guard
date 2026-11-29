import { ADDRCONFIG, type LookupAllOptions } from 'node:dns';
import { networkInterfaces } from 'node:os';

/**
 * Address families requested in the `dns.lookup` settings: 4, 6 or both.
 *
 * The `dns.ADDRCONFIG` flag in `hints` (`net` sets it when connecting without an explicit
 * family) works as in getaddrinfo: a family is asked only if the machine
 * has an address of that family on a NON-loopback interface. Without this a machine without
 * IPv6 still waited for an AAAA answer, and an upstream that loses such questions
 * turned every lookup into a timeout. If there is no such address at all (a container without
 * network), both families: the flag narrows the selection but does not make the lookup impossible.
 */
export function lookupFamilies(options: LookupAllOptions): readonly (4 | 6)[] {
  const family = options.family;
  if (family === 4 || family === 'IPv4') {
    return [4];
  }
  if (family === 6 || family === 'IPv6') {
    return [6];
  }
  if (((options.hints ?? 0) & ADDRCONFIG) === 0) {
    return [4, 6];
  }
  const configured = new Set<4 | 6>();
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (!address.internal) {
        configured.add(address.family === 'IPv6' ? 6 : 4);
      }
    }
  }
  const families = ([4, 6] as const).filter((candidate) => configured.has(candidate));
  return families.length === 0 ? [4, 6] : families;
}
