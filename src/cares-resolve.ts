import { getDefaultResultOrder, type LookupAddress } from 'node:dns';

import { CaresResolverPool } from './cares-resolver-pool';
import { lookupFamilies } from './lookup-families';
import { mergeDnsAnswers } from './merge-dns-answers';
import type { ResolveAllAddresses } from './types/resolve-all-addresses.type';

/**
 * Resolves a name into A and AAAA through c-ares: network in the event loop, without the libuv
 * thread pool. Returns a cancel: the caller's timeout removes the query
 * entirely (`resolver.cancel()`), no thread or socket stays busy.
 *
 * c-ares does not read `/etc/hosts` and nsswitch and does not apply `search`/`ndots`
 * from resolv.conf: the name is asked exactly as it was checked.
 *
 * Address order is `options.order`, and without it the process order
 * (`dns.getDefaultResultOrder()`, `--dns-result-order`): `net` does not pass the order to
 * `lookup`. `ipv6first` means IPv6 first; `ipv4first` and `verbatim` mean
 * IPv4 first (c-ares has two separate answers, there is no "getaddrinfo order" per
 * RFC 6724 for them). With `autoSelectFamily` (the default) `net` tries both
 * families anyway.
 */
export const caresResolve: ResolveAllAddresses = (hostname, options, callback) => {
  const resolver = CaresResolverPool.acquire();
  const families = lookupFamilies(options);
  const found = new Map<4 | 6, LookupAddress[]>();
  const errors: NodeJS.ErrnoException[] = [];
  let pending = families.length;
  let finished = false;

  // A synchronous throw from the second query must not leave the first one running for nobody:
  // the resolver is cancelled (its late answer is dropped by `finished`), then the throw goes on to
  // the caller, which turns it into the lookup error.
  try {
    for (const family of families) {
      const onAnswer = (error: NodeJS.ErrnoException | null, list: string[]): void => {
        if (finished) {
          return;
        }
        if (error) {
          errors.push(error);
        } else {
          found.set(
            family,
            list.map((address) => ({ address, family })),
          );
        }
        pending--;
        if (pending > 0) {
          return;
        }
        finished = true;
        CaresResolverPool.release(resolver);
        const order = options.order ?? getDefaultResultOrder();
        const merged = mergeDnsAnswers(hostname, order === 'ipv6first', found, errors);
        callback(merged.error, merged.addresses);
      };
      if (family === 4) {
        resolver.resolve4(hostname, onAnswer);
      } else {
        resolver.resolve6(hostname, onAnswer);
      }
    }
  } catch (error) {
    finished = true;
    resolver.cancel();
    throw error;
  }

  return () => {
    if (!finished) {
      finished = true;
      resolver.cancel();
    }
  };
};
