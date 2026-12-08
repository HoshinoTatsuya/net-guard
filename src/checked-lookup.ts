import type { LookupAddress, LookupOptions } from 'node:dns';
import { isIP } from 'node:net';

import type { BlockedDestinationError } from './blocked-destination.error';
import type { GuardedLookupFunction, LookupCallback } from './guarded-lookup';
import { reportBlocked } from './report-blocked';
import type { CheckedLookupSpec } from './types/checked-lookup-spec.type';
import type { ResolveAllAddresses } from './types/resolve-all-addresses.type';

/**
 * A `lookup` in the `dns.lookup` shape around a decision (`spec`): `all: true`, `family` (a number
 * or in an object), `hints` and `order` go to the resolver; the timeout cancels a cancellable
 * resolver; a rejection is reported (counter and `onBlocked`) and given with one argument, as
 * `dns.lookup` does; a synchronous resolver exception is an error in the callback; the callback is
 * called exactly once and never before the return.
 */
export function createCheckedLookup(spec: CheckedLookupSpec): GuardedLookupFunction {
  const { resolve, timeoutMs, onBlocked } = spec;
  /** Error code of a resolver that did not answer within the ceiling, as in `dns`. */
  const LOOKUP_TIMEOUT_CODE = 'ETIMEOUT';
  const fail = (callback: LookupCallback, error: NodeJS.ErrnoException): void => {
    (callback as (err: NodeJS.ErrnoException) => void)(error);
  };
  const refuse = (callback: LookupCallback, error: BlockedDestinationError): void => {
    reportBlocked(error, onBlocked);
    fail(callback, error);
  };
  const answer = (callback: LookupCallback, all: boolean, addresses: LookupAddress[]): void => {
    if (all) {
      callback(null, addresses);
      return;
    }
    const [first] = addresses;
    callback(null, first?.address ?? '', first?.family);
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

    const decided = spec.before(hostname);
    if ('refuse' in decided) {
      // Asynchronously, as in dns.lookup: the caller does not expect the callback before the return.
      process.nextTick(refuse, callback, decided.refuse);
      return;
    }
    if ('address' in decided) {
      // A literal is already checked by form; for the resolver (c-ares) it is not a name.
      process.nextTick(answer, callback, all, [{ address: decided.address, family: isIP(decided.address) }]);
      return;
    }
    const { name } = decided;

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
      const list = Array.isArray(addresses) ? addresses : [];
      const refused = spec.judge(hostname, name, list);
      if (refused !== null) {
        refuse(callback, refused);
        return;
      }
      spec.admitted?.(list);
      answer(callback, all, list);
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
