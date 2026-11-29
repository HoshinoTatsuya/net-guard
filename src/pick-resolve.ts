import { caresResolve } from './cares-resolve';
import { DNS_RESOLVER } from './constants/dns-resolver.constant';
import { systemResolve } from './system-resolve';
import type { DnsResolverKind } from './types/dns-resolver-kind.type';
import type { ResolveAllAddresses } from './types/resolve-all-addresses.type';
import { valueText } from './value-text';

/**
 * The resolver by the settings: a custom `resolve`, otherwise `resolver`: c-ares by
 * default, getaddrinfo only explicitly. Both at once or an unknown resolver
 * name is an exception at creation: a silently chosen resolver is not the one
 * that was meant.
 */
export function pickResolve(options: {
  readonly resolve?: ResolveAllAddresses;
  readonly resolver?: DnsResolverKind;
}): ResolveAllAddresses {
  const { resolve, resolver } = options;
  if (resolve !== undefined) {
    if (resolver !== undefined) {
      throw new Error('net-guard: both resolve and resolver are set, only one is needed');
    }
    return resolve;
  }
  if (resolver === undefined || resolver === DNS_RESOLVER.cAres) {
    return caresResolve;
  }
  if (resolver === DNS_RESOLVER.system) {
    return systemResolve;
  }
  throw new Error(
    `net-guard: unknown resolver "${valueText(resolver)}": expected '${DNS_RESOLVER.cAres}' or '${DNS_RESOLVER.system}'`,
  );
}
