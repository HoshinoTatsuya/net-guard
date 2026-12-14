import http = require('node:http');
import https = require('node:https');

import type { ConnectionGuardOptions } from './connection-guard-options';
import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { PROCESS_GUARD_PROBES } from './constants/process-guard-probes.constant';
import { UNDICI_DISPATCHER_SLOTS } from './constants/undici-dispatcher-slots.constant';
import { fetchRealmGlobal } from './fetch-realm-global';
import { createGuardedAgents } from './guarded-agent';
import { createGuardedDispatcher } from './guarded-dispatcher';
import { netGuardError } from './net-guard-error';
import { probeFetch } from './probe-fetch';
import { probeRequest } from './probe-request';
import { restoreDispatcherSlot } from './restore-dispatcher-slot';
import type { ProcessGuard } from './types/process-guard.type';
import type { ProcessUndiciModule } from './types/process-undici-module.type';
import { writeDispatcherSlot } from './write-dispatcher-slot';

/**
 * Puts the guard in front of the clients that take a process-wide default: Node's built-in `fetch`
 * and the `fetch` of the undici package (the global dispatcher), and every `http`/`https` request
 * without an agent of its own (`http.globalAgent`, `https.globalAgent`). Then PROVES it: one request
 * per client to a target the policy always refuses (`0.0.0.0/8`, see `PROCESS_GUARD_PROBES`) must be
 * refused by the guard. If any client is not, everything is put back and the promise rejects with
 * `ERR_NET_GUARD_PROCESS_GUARD_UNVERIFIED`: a process-wide guard that silently does not apply is the
 * failure this function exists to prevent.
 *
 * ```ts
 * import * as undici from 'undici';
 * const guard = await installProcessGuard(undici, { allow: createAllowRules([...]) });
 * ```
 *
 * Why not just `undici.setGlobalDispatcher(createGuardedDispatcher(undici))`: the undici package 7
 * writes only the slot that Node 24's built-in `fetch` reads; Node 26 reads another one (measured with
 * 7.10.0 on 26.13.1: the built-in `fetch` connected without the check and without an error). This
 * writes the dispatcher into both slots, in this realm and in the realm the built-in `fetch` comes
 * from, and leaves the verdict to the probes.
 *
 * Every request of the process now goes through the policy, the application's own calls to internal
 * services too: give them allow rules (`allow`). Install it at startup, before other modules keep a
 * reference to a global agent; a library with its own agent, `tls.connect`, `http2` and child processes
 * are not covered. The probe refusals count in `netGuardStats()` (one per client) and are not passed to
 * your `onBlocked`. `restore()` puts back what was there before.
 */
export async function installProcessGuard<D>(
  undici: ProcessUndiciModule<D>,
  options: ConnectionGuardOptions = {},
): Promise<ProcessGuard<D>> {
  if (typeof undici?.setGlobalDispatcher !== 'function') {
    throw new TypeError(
      'installProcessGuard: pass the undici module (import * as undici from "undici"): setGlobalDispatcher is missing',
    );
  }
  const { timeoutMs, urls } = PROCESS_GUARD_PROBES;
  const probeHosts = new Set(Object.values(urls).map((url) => new URL(url).hostname));
  const refused = new Set<string>();
  let probing = true;
  const guardOptions: ConnectionGuardOptions = {
    ...options,
    onBlocked: (event) => {
      if (probing && probeHosts.has(event.target)) {
        refused.add(event.target);
        return;
      }
      options.onBlocked?.(event);
    },
  };
  const dispatcher = createGuardedDispatcher(undici, guardOptions);
  const agents = createGuardedAgents(guardOptions);

  const realms = [...new Set<object>([globalThis, fetchRealmGlobal()])];
  const slots = [UNDICI_DISPATCHER_SLOTS.v1, UNDICI_DISPATCHER_SLOTS.v2];
  const savedSlots = realms.flatMap((realm) =>
    slots.map((slot) => ({ realm, slot, descriptor: Object.getOwnPropertyDescriptor(realm, slot) })),
  );
  const savedAgents = { http: http.globalAgent, https: https.globalAgent };
  const restore = (): void => {
    for (const { realm, slot, descriptor } of savedSlots) {
      restoreDispatcherSlot(realm, slot, descriptor);
    }
    http.globalAgent = savedAgents.http;
    https.globalAgent = savedAgents.https;
  };

  const firstBefore = (globalThis as Record<symbol, unknown>)[UNDICI_DISPATCHER_SLOTS.v1];
  try {
    undici.setGlobalDispatcher(dispatcher);
    // The first slot (read by Node 24's built-in fetch) needs a dispatcher with the old handler API:
    // undici 7 writes the dispatcher itself there, undici 8.12.4 a `Dispatcher1Wrapper` of it, undici
    // 8.0.0 nothing (measured: the slot kept Node's own Agent). Then the package's wrapper is used.
    // The second slot (read by Node 26) always gets the dispatcher itself: undici 8 puts it there,
    // undici 7 does not, and a dispatcher from an older major is accepted there.
    let firstSlot = (globalThis as Record<symbol, unknown>)[UNDICI_DISPATCHER_SLOTS.v1];
    if (firstSlot === firstBefore && firstSlot !== dispatcher) {
      firstSlot =
        undici.Dispatcher1Wrapper === undefined ? dispatcher : new undici.Dispatcher1Wrapper(dispatcher);
    }
    for (const realm of realms) {
      writeDispatcherSlot(realm, UNDICI_DISPATCHER_SLOTS.v1, firstSlot);
      writeDispatcherSlot(realm, UNDICI_DISPATCHER_SLOTS.v2, dispatcher);
    }
    http.globalAgent = agents.http;
    https.globalAgent = agents.https;
  } catch (error) {
    restore();
    throw error;
  }

  const probes: Array<{ readonly client: string; readonly url: string; readonly done: Promise<void> }> = [
    {
      client: 'the built-in fetch',
      url: urls.builtInFetch,
      done: probeFetch(
        (globalThis as { fetch: unknown }).fetch as Parameters<typeof probeFetch>[0],
        urls.builtInFetch,
        timeoutMs,
      ),
    },
    {
      client: 'http.globalAgent',
      url: urls.http,
      done: probeRequest((url, opts, callback) => http.get(url, opts, callback), urls.http, timeoutMs),
    },
    {
      client: 'https.globalAgent',
      url: urls.https,
      done: probeRequest((url, opts, callback) => https.get(url, opts, callback), urls.https, timeoutMs),
    },
  ];
  if (typeof undici.fetch === 'function') {
    probes.push({
      client: 'the fetch of the undici package',
      url: urls.undiciFetch,
      done: probeFetch(undici.fetch, urls.undiciFetch, timeoutMs),
    });
  }
  await Promise.all(probes.map((probe) => probe.done));
  probing = false;

  const unguarded = probes.filter((probe) => !refused.has(new URL(probe.url).hostname)).map((p) => p.client);
  if (unguarded.length > 0) {
    restore();
    throw netGuardError(
      NET_GUARD_ERROR_CODE.processGuardUnverified,
      `installProcessGuard: ${unguarded.join(', ')} did not go through the guard (Node ${process.versions.node}, ` +
        `built-in undici ${process.versions.undici ?? 'unknown'}); everything was put back, nothing is installed`,
    );
  }
  return Object.freeze({ dispatcher, agents, restore });
}
