import type { AgentOptions, Agent as HttpAgent } from 'node:http';
import type { Agent as HttpsAgent } from 'node:https';

import { NET_GUARD_DEFAULTS } from './constants/net-guard-defaults.constant';
import type { GuardedAgentOptions } from './guarded-agent';
import { createGuardedAgents } from './guarded-agent';
import type { GuardedClientLimits } from './types/guarded-client-limits.type';

/**
 * got settings under which the guard is not bypassed: `http`/`https` agents (got
 * picks by the target protocol, redirects too), `http2: false` (got's http2
 * goes through its own wrapper around the agents), ceilings for redirects and time.
 * got has no body ceiling: for an untrusted response read the body as a stream with
 * your own counter or use `createSafeFetch`.
 *
 * ```ts
 * const client = got.extend(guardedGotOptions());
 * ```
 *
 * No dependency on got: this is a settings object. Verified by a contract (shape,
 * guarded agents), not on real got.
 */
export function guardedGotOptions(
  options: GuardedAgentOptions<AgentOptions> & Omit<GuardedClientLimits, 'maxResponseBytes'> = {},
): {
  readonly agent: { readonly http: HttpAgent; readonly https: HttpsAgent };
  readonly http2: false;
  readonly maxRedirects: number;
  readonly timeout: { readonly request: number };
} {
  const { maxRedirects, timeoutMs, ...agentOptions } = options;
  return {
    agent: createGuardedAgents(agentOptions),
    http2: false,
    maxRedirects: maxRedirects ?? NET_GUARD_DEFAULTS.maxRedirects,
    timeout: { request: timeoutMs ?? NET_GUARD_DEFAULTS.fetchTimeoutMs },
  };
}
