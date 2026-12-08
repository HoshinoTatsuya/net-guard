import type { AgentOptions, Agent as HttpAgent } from 'node:http';
import type { Agent as HttpsAgent } from 'node:https';

import { NET_GUARD_DEFAULTS } from './constants/net-guard-defaults.constant';
import type { GuardedAgentOptions } from './guarded-agent';
import { createGuardedAgents } from './guarded-agent';
import type { GuardedClientLimits } from './types/guarded-client-limits.type';

/**
 * axios settings under which the guard is not bypassed: a pair of guarded agents
 * (axios and follow-redirects pick the agent by the protocol of the TARGET: a redirect to
 * `http://` goes through `httpAgent`), `proxy: false` (otherwise axios reads
 * `HTTP_PROXY`/`HTTPS_PROXY` and connects to the proxy: the check moves from the
 * target to the proxy), `httpVersion: 1` (axios 1.x with `httpVersion: 2` opens its own http2
 * session and never asks an agent: measured with axios 1.21.1, `127.0.0.1` answered `200`),
 * ceilings for redirects, body and time.
 *
 * axios's `timeout` is not a total ceiling like the safe fetch's `timeoutMs`: a timer up to the
 * response head (across redirects), then a socket idle timeout, so a body that trickles in is not
 * capped in total; pass `signal: AbortSignal.timeout(ms)` per request for that. A per-request
 * `httpVersion: 2` or `transport` goes around the agents.
 *
 * ```ts
 * const client = axios.create(guardedAxiosConfig({ extraBlockedSubnets: ['10.200.0.0/16'] }));
 * ```
 *
 * No dependency on axios: this is a settings object. Verified by a contract (shape,
 * guarded agents), not on real axios.
 */
export function guardedAxiosConfig(options: GuardedAgentOptions<AgentOptions> & GuardedClientLimits = {}): {
  readonly httpAgent: HttpAgent;
  readonly httpsAgent: HttpsAgent;
  readonly proxy: false;
  readonly httpVersion: 1;
  readonly maxRedirects: number;
  readonly maxContentLength: number;
  readonly maxBodyLength: number;
  readonly timeout: number;
} {
  const { maxRedirects, maxResponseBytes, timeoutMs, ...agentOptions } = options;
  const agents = createGuardedAgents(agentOptions);
  const maxBytes = maxResponseBytes ?? NET_GUARD_DEFAULTS.maxResponseBytes;
  return {
    httpAgent: agents.http,
    httpsAgent: agents.https,
    proxy: false,
    httpVersion: 1,
    maxRedirects: maxRedirects ?? NET_GUARD_DEFAULTS.maxRedirects,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    timeout: timeoutMs ?? NET_GUARD_DEFAULTS.fetchTimeoutMs,
  };
}
