import type { LookupAddress } from 'node:dns';

/**
 * Merges the A and AAAA answers. Addresses: IPv4 first, then IPv6 (`ipv6first`
 * the other way round). An answer of one family when the other failed is an answer: the connection
 * goes only to the received addresses, and all of them are checked. With no
 * address at all: the first failure other than "no name/no records" (`ETIMEOUT`,
 * `ESERVFAIL`…), otherwise `ENOTFOUND`, as in `dns.lookup` (the answers are in `cause`).
 */
export function mergeDnsAnswers(
  hostname: string,
  ipv6First: boolean,
  found: ReadonlyMap<4 | 6, LookupAddress[]>,
  errors: readonly NodeJS.ErrnoException[],
): { readonly error: NodeJS.ErrnoException | null; readonly addresses: LookupAddress[] } {
  const order: readonly (4 | 6)[] = ipv6First ? [6, 4] : [4, 6];
  const addresses = order.flatMap((family) => found.get(family) ?? []);
  if (addresses.length > 0) {
    return { error: null, addresses };
  }
  // "No such name" and "no records of this type" are the only answers that mean "no addresses".
  const failure = errors.find((error) => error.code !== 'ENOTFOUND' && error.code !== 'ENODATA');
  const notFound = Object.assign(new Error(`ENOTFOUND ${hostname}`, { cause: errors[0] }), {
    code: 'ENOTFOUND',
    hostname,
    syscall: 'resolve',
  });
  return { error: failure ?? notFound, addresses: [] };
}
