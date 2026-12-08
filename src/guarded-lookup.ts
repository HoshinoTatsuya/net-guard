import type { LookupAddress, LookupOptions } from 'node:dns';
import { createPolicyLookup } from './policy-lookup';
import { refuseAllowOption } from './refuse-allow-option';
import type { DnsResolverKind } from './types/dns-resolver-kind.type';
import type { NetGuardPolicy } from './types/net-guard-policy.type';
import type { OnBlocked } from './types/on-blocked.type';
import type { ResolveAllAddresses } from './types/resolve-all-addresses.type';

export type { ResolveAllAddresses } from './types/resolve-all-addresses.type';

/** The `dns.lookup` callback: one address and family, or an array with `all: true`. */
export type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/** The `dns.lookup` shape: fits as `lookup` in `net`/`tls`/`http(s).Agent` and undici `connect`. */
export interface GuardedLookupFunction {
  (hostname: string, options: LookupOptions | number, callback: LookupCallback): void;
  (hostname: string, callback: LookupCallback): void;
}

export interface GuardedLookupOptions extends NetGuardPolicy {
  /** A custom resolver instead of the built-in one (own DNS, tests without network). May return a cancel. */
  readonly resolve?: ResolveAllAddresses;
  /**
   * Built-in resolver: `'c-ares'` (the default; does not occupy the thread pool,
   * the timeout cancels the query) or `'system'` (getaddrinfo: `/etc/hosts`,
   * nsswitch; the pool thread is busy until the answer, no more concurrent ones than the shared
   * process ceiling). Together with `resolve` it is an exception.
   */
  readonly resolver?: DnsResolverKind;
  /** Resolver wait ceiling, ms (`NET_GUARD_DEFAULTS.lookupTimeoutMs`); no answer gives an `ETIMEOUT` error. */
  readonly lookupTimeoutMs?: number;
  /** Audit hook: every guard rejection (see `OnBlocked`). */
  readonly onBlocked?: OnBlocked;
}

/**
 * A `lookup` for an HTTP client that checks exactly the addresses the
 * client WILL CONNECT to: resolves the name into all addresses and refuses if AT LEAST
 * ONE is not public (rather than "the first one is public, so it is fine"). This closes
 * DNS rebinding between the check and the connection: there is no second resolution
 * an attacker could swap.
 *
 * The default resolver is c-ares (`dns.Resolver`): it does not occupy the libuv thread pool,
 * and the timeout CANCELS the query. `dns.lookup` (getaddrinfo) is used only with
 * `resolver: 'system'`: the timeout does not free its pool thread.
 *
 * The resolver receives the name in the form it was checked in (WHATWG URL:
 * lower case, punycode), not the caller's raw string. An address literal
 * never goes to DNS.
 *
 * Supports `all: true` (`net` calls it with `autoSelectFamily`), `family`
 * (as a number or in an object), `hints`, `order`: they go to the resolver.
 * A rejection is a `BlockedDestinationError` with the code
 * `NET_GUARD_ERROR_CODE.blockedDestination`; a resolver error is passed as
 * is, a synchronous resolver exception also becomes an error in the callback. The callback
 * is called exactly once.
 *
 * WARNING: a `lookup` in the agent alone is NOT ENOUGH. If the request host is an address literal
 * (`http://169.254.169.254/`), `net` connects without `lookup`, and this function
 * is not called at all. For `node:http(s)` use `createGuardedHttpAgent` /
 * `createGuardedHttpsAgent`, for undici `createGuardedConnect`, for http2
 * `createGuardedHttp2Connect`.
 */
export function createGuardedLookup(options: GuardedLookupOptions = {}): GuardedLookupFunction {
  refuseAllowOption(
    options,
    'createGuardedLookup',
    'allow rules need the scheme and port of the connection, which a bare lookup does not see; ' +
      'pass allow to the agents (createGuardedAgents), the undici connector or dispatcher, http2 or the proxy agents',
  );
  return createPolicyLookup(options);
}

/** `createGuardedLookup()` with the built-in policy and the c-ares resolver. */
export const guardedLookup: GuardedLookupFunction = createGuardedLookup();
