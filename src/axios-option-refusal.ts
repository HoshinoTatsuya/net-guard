import type { FixedAxiosSettings } from './types/fixed-axios-settings.type';

/**
 * Why a config would open a connection the guard does not see, or `null`. Each line was measured with
 * axios 1.21.1 against a loopback server (`scripts/consumer-matrix.sh`, the client case):
 * - another `httpAgent`/`httpsAgent` (also `null` or `false`: axios then uses Node's global agent);
 * - `proxy` other than `false`: an object sends the request to that proxy with the target as a string,
 *   and `null`/`undefined` makes axios read `HTTP_PROXY`; the guard checks the proxy, never the target;
 * - `httpVersion: 2`: axios opens its own http2 session with `http2.connect` and asks no agent;
 * - `adapter` other than `'http'`: `'fetch'` uses the global fetch, a function connects as it likes;
 * - `transport`: replaces the module that makes the request;
 * - `socketPath`: a unix socket (the agent refuses it too).
 * `lookup` and `family` are not here: the guarded agent replaces the lookup of every connection.
 */
export function axiosOptionRefusal(
  config: Record<string, unknown>,
  fixed: FixedAxiosSettings,
): string | null {
  if (config.httpAgent !== fixed.httpAgent) {
    return "httpAgent is not the guarded http agent (null and false mean Node's global agent)";
  }
  if (config.httpsAgent !== fixed.httpsAgent) {
    return "httpsAgent is not the guarded https agent (null and false mean Node's global agent)";
  }
  if (config.proxy !== false) {
    return (
      'proxy must stay false: a proxy (or HTTP_PROXY, which axios reads when proxy is not false) ' +
      'receives the target unchecked; for a proxy use createGuardedProxyAgents'
    );
  }
  if (config.httpVersion !== undefined && Number(config.httpVersion) !== 1) {
    return (
      'httpVersion 2 opens an http2 session of axios that no agent sees; for http2 use ' +
      'createGuardedHttp2Connect'
    );
  }
  if (config.adapter !== 'http') {
    return "adapter must stay 'http': the fetch adapter and adapter functions connect without the agents";
  }
  if (config.transport !== undefined) {
    return 'transport replaces the module that opens the connection';
  }
  if (config.socketPath !== undefined && config.socketPath !== null) {
    return 'socketPath connects to a unix socket without the host check';
  }
  return null;
}
