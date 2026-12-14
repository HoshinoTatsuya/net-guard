import type { AgentOptions as HttpsAgentOptions } from 'node:https';

import { FIXED_AXIOS_KEYS } from './constants/fixed-axios-keys.constant';
import { NET_GUARD_DEFAULTS } from './constants/net-guard-defaults.constant';
import { guardAxiosInstance } from './guard-axios-instance';
import type { GuardedAgentOptions } from './guarded-agent';
import { createGuardedAgents } from './guarded-agent';
import { refuseFixedKeys } from './refuse-fixed-keys';
import type { AxiosInstanceLike } from './types/axios-instance-like.type';
import type { FixedAxiosSettings } from './types/fixed-axios-settings.type';
import type { GuardedClientLimits } from './types/guarded-client-limits.type';

export type { AxiosInstanceLike } from './types/axios-instance-like.type';

/**
 * An axios instance that connects only through the guarded agents, whatever a request passes. A settings
 * object cannot give that: axios lets every request override every default, and with axios 1.21.1 a
 * request with `httpVersion: 2`, another or `null` agent, `adapter: 'fetch'` or `proxy` reached a loopback
 * server through `axios.create(settings)` (the table in the README). The instance refuses such a request
 * with `ERR_NET_GUARD_CLIENT_OPTION` before it connects, also when an interceptor, a `transformRequest`
 * or `beforeRedirect` changed the config, and `instance.create()` gives a guarded child.
 *
 * Fixed: the guarded `httpAgent`/`httpsAgent` (one guard for both), `proxy: false`, `httpVersion: 1`,
 * `adapter: 'http'`. `config` is the rest of the instance settings (`baseURL`, `headers`, ...); a fixed
 * key in it is an exception. The ceilings for redirects, body and time come from `options` and are
 * defaults, not part of the guard: a value in `config` or in a request replaces them.
 *
 * ```ts
 * import axios from 'axios';
 * const client = createGuardedAxios(axios, { extraBlockedSubnets: ['10.200.0.0/16'] }, { baseURL });
 * ```
 *
 * axios's `timeout` is not a total ceiling like the safe fetch's `timeoutMs`: a timer up to the
 * response head (across redirects), then a socket idle timeout, so a body that trickles in is not
 * capped in total; pass `signal: AbortSignal.timeout(ms)` per request for that.
 *
 * No dependency on axios: it takes the module (or an instance) and calls its `create`.
 */
export function createGuardedAxios<I extends AxiosInstanceLike, C extends object>(
  axios: { create(config: C): I },
  options: GuardedAgentOptions<HttpsAgentOptions> & GuardedClientLimits = {},
  config?: C,
): I {
  const { maxRedirects, maxResponseBytes, timeoutMs, ...agentOptions } = options;
  if (config !== undefined) {
    refuseFixedKeys('createGuardedAxios', config, FIXED_AXIOS_KEYS);
  }
  const agents = createGuardedAgents(agentOptions);
  const maxBytes = maxResponseBytes ?? NET_GUARD_DEFAULTS.maxResponseBytes;
  const fixed: FixedAxiosSettings = { httpAgent: agents.http, httpsAgent: agents.https };
  const instance = axios.create({
    maxRedirects: maxRedirects ?? NET_GUARD_DEFAULTS.maxRedirects,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    timeout: timeoutMs ?? NET_GUARD_DEFAULTS.fetchTimeoutMs,
    ...config,
    ...fixed,
    proxy: false,
    httpVersion: 1,
    adapter: 'http',
  } as unknown as C);
  return guardAxiosInstance(instance, fixed);
}
