import { classifyHost, hostPortMode } from './classify-host';
import { compilePolicy } from './compile-policy';
import { CHECK_ONLY } from './constants/check-only.constant';
import { isBlockedAddress } from './is-blocked-ip';
import { lookupTimeoutMs } from './lookup-timeout-ms';
import { pickResolve } from './pick-resolve';
import { raceHostLookup } from './race-host-lookup';
import { refuseAllowOption } from './refuse-allow-option';
import { resolveWithin } from './resolve-within';
import type { HostLookup } from './types/host-lookup.type';
import type { NonPublicHostOptions } from './types/net-guard-policy.type';
import { valueText } from './value-text';

/**
 * Checks a host TOGETHER with its addresses: first the name form, then every address
 * it resolved to. Needed where the request goes out later and not from us
 * (queueing a task, storing a target): a name check alone
 * would let `evil.example` pointing to 10.0.0.1 through.
 *
 * An address literal (`8.8.8.8`, `[2606:4700::1111]`, a bare `2606:4700::1111`) does not
 * go to DNS: it is already checked by form. The resolver receives the name in the
 * checked form (lower case, punycode).
 *
 * The default resolver is c-ares (`resolver: 'system'` means getaddrinfo under the shared
 * process ceiling); a custom one is the second argument `lookup`.
 *
 * A resolver failure and an empty answer are a rejection: "could not resolve" does not mean
 * "public". Limitation: it does not close DNS rebinding between this check and the connection;
 * for that use the guarded agent/connector of the HTTP client or
 * the address check of the established connection (`isBlockedIp` on
 * `socket.remoteAddress`).
 */
export async function nonPublicResolvedReason(
  host: string,
  lookup?: HostLookup,
  options?: NonPublicHostOptions,
): Promise<string | null> {
  refuseAllowOption(options, 'nonPublicResolvedReason', CHECK_ONLY);
  const policy = compilePolicy(options);
  const timeoutMs = lookupTimeoutMs(options?.lookupTimeoutMs);
  // A typo in the resolver choice is an exception even with a custom lookup.
  const resolve = pickResolve(options?.resolver === undefined ? {} : { resolver: options.resolver });
  const classified = classifyHost(host, policy, hostPortMode(options?.allowPort));
  if (classified.reason !== null) {
    return classified.reason;
  }
  if (classified.literal) {
    return null;
  }
  const { hostname } = classified;
  let addresses: ReadonlyArray<{ readonly address: string }>;
  try {
    addresses =
      lookup === undefined
        ? await resolveWithin(resolve, hostname, timeoutMs)
        : await raceHostLookup(lookup, hostname, timeoutMs);
  } catch (error) {
    const message = error instanceof Error ? error.message : valueText(error);
    return `name "${hostname}" did not resolve: ${message}`;
  }
  if (addresses.length === 0) {
    return `name "${hostname}" did not resolve to any address`;
  }
  const blocked = addresses.find(({ address }) => isBlockedAddress(address, policy));
  return blocked ? `name "${hostname}" resolves to the non-public address ${blocked.address}` : null;
}
