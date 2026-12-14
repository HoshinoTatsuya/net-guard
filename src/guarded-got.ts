import type { AgentOptions as HttpsAgentOptions } from 'node:https';

import { clientOptionError } from './client-option-error';
import { FIXED_GOT_KEYS } from './constants/fixed-got-keys.constant';
import { NET_GUARD_DEFAULTS } from './constants/net-guard-defaults.constant';
import type { GuardedAgentOptions } from './guarded-agent';
import { createGuardedAgents } from './guarded-agent';
import { guardedGotRequest } from './guarded-got-request';
import { refuseFixedKeys } from './refuse-fixed-keys';
import type { GuardedClientLimits } from './types/guarded-client-limits.type';

/**
 * A got instance that connects only through the guarded agents, whatever a request passes. A settings
 * object cannot give that: got lets every request override every default, and with got 16.2.0 a
 * request with another agent (or `agent: { http: false }`), `http2: true` without the https agent, or
 * `h2session`, and a `beforeRequest`/`beforeRedirect` hook replacing the agent, reached a loopback server
 * through `got.extend(settings)` (the table in the README).
 *
 * The instance sets got's `request` option to a function that connects only through the guarded agent of
 * the URL's protocol (one guard for both), refusing anything else with `ERR_NET_GUARD_CLIENT_OPTION`;
 * got calls it after every hook, on every redirect and retry. A request that replaces `request` itself is
 * refused by a `beforeRequest` hook that the guard keeps last in the hook list. Also fixed:
 * `http2: false`. `defaults` is the rest of the instance settings (`prefixUrl`, `headers`, `hooks`,
 * ...); `agent`, `request`, `http2`, `h2session` or `createConnection` in it is an exception. The
 * ceilings for redirects and time come from `options` and win over `defaults`, but a request can change
 * them: they are defaults, not part of the guard.
 *
 * ```ts
 * import got from 'got';
 * const client = createGuardedGot(got, { extraBlockedSubnets: ['10.200.0.0/16'] });
 * ```
 *
 * `timeout.request` (from `timeoutMs`) is one timer per attempt, measured with 600 ms against a loopback
 * server: got 16.2.0 counts every redirect hop and the body in it (two hops of 400 ms: `ETIMEDOUT` at
 * 606 ms; a body trickling for 1.2 s: at 603 ms, also as a stream); got 13.0.0 restarts it on each redirect
 * (the two hops answered after 806 ms) and counts the body. got retries a GET that timed out (twice by
 * default, with a pause): the trickling body failed after 4.9 s with the default retry, so for a total
 * ceiling pass `retry: { limit: 0 }` in `defaults`. got has no body size ceiling: for an untrusted response
 * read the body as a stream with your own counter or use `createSafeFetch`.
 *
 * No dependency on got: it takes the got instance (the default export, or one of yours) and calls its
 * `extend`.
 */
export function createGuardedGot<G, C extends object>(
  got: { extend(...options: C[]): G },
  options: GuardedAgentOptions<HttpsAgentOptions> & Omit<GuardedClientLimits, 'maxResponseBytes'> = {},
  defaults?: C,
): G {
  const { maxRedirects, timeoutMs, ...agentOptions } = options;
  if (defaults !== undefined) {
    refuseFixedKeys(
      'createGuardedGot',
      defaults,
      FIXED_GOT_KEYS,
      (key, value) => key === 'http2' && value === false,
    );
  }
  const agents = createGuardedAgents(agentOptions);
  const request = guardedGotRequest(agents.http, agents.https);
  const requestKept = (gotOptions: Record<string, unknown>): void => {
    if (gotOptions.request !== request) {
      throw clientOptionError(
        'createGuardedGot',
        'request was replaced: the request function opens the connection',
      );
    }
  };
  // Runs where got put it among the beforeRequest hooks and moves the same check to the end of the list,
  // after every hook a request or an extend() added (got runs the list it is iterating, so a pushed
  // hook runs in this same round).
  const keepLast = (gotOptions: Record<string, unknown>): void => {
    requestKept(gotOptions);
    const hooks = (gotOptions.hooks as { beforeRequest: unknown[] }).beforeRequest;
    if (hooks.at(-1) !== requestKept) {
      hooks.push(requestKept);
    }
  };
  const guarded = {
    agent: { http: agents.http, https: agents.https },
    http2: false,
    request,
    maxRedirects: maxRedirects ?? NET_GUARD_DEFAULTS.maxRedirects,
    timeout: { request: timeoutMs ?? NET_GUARD_DEFAULTS.fetchTimeoutMs },
    hooks: { beforeRequest: [keepLast] },
  } as unknown as C;
  return defaults === undefined ? got.extend(guarded) : got.extend(defaults, guarded);
}
