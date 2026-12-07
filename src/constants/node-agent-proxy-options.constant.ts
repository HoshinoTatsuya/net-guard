/**
 * Settings of `http(s).Agent` with which Node itself sends the request to a proxy. With
 * `proxyEnv` (Node 24.5+) the agent connects to the proxy and hands it the TARGET as a string:
 * the agent's `createConnection` sees a name it has no reason to resolve, the guarded `lookup` is
 * never called for the target, and a name resolving to `127.0.0.1` went through the proxy.
 */
export const NODE_AGENT_PROXY_OPTIONS = ['proxyEnv'] as const;
