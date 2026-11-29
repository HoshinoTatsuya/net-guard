import { lookup as dnsLookup, type LookupAddress } from 'node:dns';

import { acquireSystemLookup } from './acquire-system-lookup';
import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { SYSTEM_LOOKUP } from './constants/system-lookup.constant';
import { netGuardState } from './net-guard-state';
import { systemLookupLimit } from './system-lookup-limit';
import type { ResolveAllAddresses } from './types/resolve-all-addresses.type';

/**
 * `dns.lookup` (getaddrinfo) under a process-wide ceiling. A libuv pool thread
 * is busy until the REAL getaddrinfo answer: the caller's timeout does not
 * free it, there is no cancellation. So the slot is returned only on the answer.
 *
 * Above the ceiling a lookup WAITS for a slot in the package queue, not in the libuv pool: waiting
 * does not occupy a thread, and the caller's timeout removes it from the queue (cancellation).
 * Previously (before 0.7.0) the rejection was immediate, and with a ceiling of 1 (the default pool)
 * two concurrent fast lookups already failed. An immediate
 * `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` happens only when there are more waiting than
 * `SYSTEM_LOOKUP.maxWaiting`.
 */
export const systemResolve: ResolveAllAddresses = (hostname, options, callback) => {
  const run = (release: () => void): void => {
    try {
      dnsLookup(hostname, options, (error, addresses) => {
        release();
        callback(error, addresses as LookupAddress[]);
      });
    } catch (error) {
      release();
      callback(error as NodeJS.ErrnoException, []);
    }
  };
  const limit = systemLookupLimit();
  const release = acquireSystemLookup(limit);
  if (release !== null) {
    // A synchronous dns.lookup exception stays an exception, as before: the caller catches it.
    try {
      dnsLookup(hostname, options, (error, addresses) => {
        release();
        callback(error, addresses as LookupAddress[]);
      });
    } catch (error) {
      release();
      throw error;
    }
    return undefined;
  }
  const state = netGuardState();
  state.systemWaiting ??= [];
  const waiting = state.systemWaiting;
  if (waiting.length >= SYSTEM_LOOKUP.maxWaiting) {
    state.systemRefused++;
    const busy = Object.assign(
      new Error(
        `system resolver is busy: ${state.systemInFlight} lookup(s) are waiting for a getaddrinfo answer ` +
          `(ceiling ${limit} with UV_THREADPOOL_SIZE=${process.env.UV_THREADPOOL_SIZE ?? 4}) and another ` +
          `${waiting.length} are waiting for a slot: ${hostname}`,
      ),
      { code: NET_GUARD_ERROR_CODE.systemLookupBusy, hostname },
    );
    process.nextTick(callback, busy, []);
    return undefined;
  }
  // The slot will come with another lookup's answer, asynchronously, from its callback.
  waiting.push(run);
  return () => {
    const index = waiting.indexOf(run);
    if (index >= 0) {
      waiting.splice(index, 1);
    }
  };
};
