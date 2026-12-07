import type { LookupAddress, LookupOptions } from 'node:dns';
import { isIP } from 'node:net';

import { BlockedDestinationError } from './blocked-destination.error';
import { classifyHost } from './classify-host';
import { compilePolicy } from './compile-policy';
import { BLOCK_STAGE } from './constants/block-stage.constant';
import { HOST_PORT_MODE } from './constants/host-port-mode.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import { isBlockedAddress } from './is-blocked-ip';
import { lookupTimeoutMs } from './lookup-timeout-ms';
import { pickResolve } from './pick-resolve';
import { reportBlocked } from './report-blocked';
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

/** Error code of a resolver that did not answer within the ceiling, as in `dns`. */
const LOOKUP_TIMEOUT_CODE = 'ETIMEOUT';

/** A rejection with one argument, as in `dns.lookup`: there is no address on error. */
const fail = (callback: LookupCallback, error: NodeJS.ErrnoException): void => {
  (callback as (err: NodeJS.ErrnoException) => void)(error);
};

/** The answer in the requested form: an array with `all: true`, otherwise the first address and family. */
const answer = (callback: LookupCallback, all: boolean, addresses: LookupAddress[]): void => {
  if (all) {
    callback(null, addresses);
    return;
  }
  const [first] = addresses;
  callback(null, first?.address ?? '', first?.family);
};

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
  // A typo in the settings is an exception here, at creation, not on a request.
  const policy = compilePolicy(options);
  const resolve = pickResolve(options);
  const timeoutMs = lookupTimeoutMs(options.lookupTimeoutMs);
  const { onBlocked } = options;

  const refuse = (callback: LookupCallback, error: BlockedDestinationError): void => {
    reportBlocked(error, onBlocked);
    fail(callback, error);
  };

  return function guardedLookup(
    hostname: string,
    optionsOrCallback: LookupOptions | number | LookupCallback,
    maybeCallback?: LookupCallback,
  ): void {
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback;
    if (typeof callback !== 'function') {
      throw new TypeError('guardedLookup: a callback is required');
    }
    let requested: LookupOptions;
    if (typeof optionsOrCallback === 'function') {
      requested = {};
    } else if (typeof optionsOrCallback === 'number') {
      requested = { family: optionsOrCallback };
    } else {
      requested = optionsOrCallback ?? {};
    }
    const all = requested.all === true;

    // A name from `net` carries no port; `[address]:port` here is not a name but a rejection.
    const classified = classifyHost(hostname, policy, HOST_PORT_MODE.forbid);
    if (classified.reason !== null) {
      // Asynchronously, as in dns.lookup: the caller does not expect the callback before the return.
      process.nextTick(refuse, callback, new BlockedDestinationError(hostname, classified.reason));
      return;
    }
    if (classified.literal) {
      // The literal is already checked by form; for the resolver (c-ares) it is not a name.
      const address = classified.hostname.replace(IP_ADDRESS_SYNTAX.brackets, '$1');
      process.nextTick(answer, callback, all, [{ address, family: isIP(address) }]);
      return;
    }
    const name = classified.hostname;

    let settled = false;
    let cancel: Exclude<ReturnType<ResolveAllAddresses>, void> | undefined;
    const timer = setTimeout(() => {
      settled = true;
      // A cancellable resolver (c-ares) removes the query; getaddrinfo does not, its thread holds the ceiling.
      // A cancel may name the real cause (a system lookup that never got a slot): that error, not ETIMEOUT.
      const cause = cancel?.();
      fail(
        callback,
        cause instanceof Error
          ? cause
          : Object.assign(new Error(`resolver did not answer within ${timeoutMs} ms: ${hostname}`), {
              code: LOOKUP_TIMEOUT_CODE,
              hostname,
            }),
      );
    }, timeoutMs);
    // The timer does not hold the process: a late resolver answer is simply discarded.
    timer.unref();

    const onAnswer = (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error) {
        fail(callback, error);
        return;
      }
      if (!Array.isArray(addresses) || addresses.length === 0) {
        refuse(
          callback,
          new BlockedDestinationError(
            hostname,
            `name "${name}" did not resolve to any address`,
            undefined,
            BLOCK_STAGE.emptyAnswer,
          ),
        );
        return;
      }
      const blocked = addresses.find(({ address }) => isBlockedAddress(address, policy));
      if (blocked !== undefined) {
        refuse(
          callback,
          new BlockedDestinationError(
            hostname,
            `name "${name}" resolves to the non-public address ${blocked.address}`,
            blocked.address,
            BLOCK_STAGE.address,
          ),
        );
        return;
      }
      answer(callback, all, addresses);
    };

    try {
      cancel = resolve(name, { ...requested, all: true }, onAnswer) ?? undefined;
    } catch (error) {
      // A synchronous resolver exception is an error in the callback, exactly one: the timer is cleared.
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        process.nextTick(fail, callback, error as NodeJS.ErrnoException);
      }
    }
  };
}

/** `createGuardedLookup()` with the built-in policy and the c-ares resolver. */
export const guardedLookup: GuardedLookupFunction = createGuardedLookup();
