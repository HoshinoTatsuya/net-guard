import { NODE_AGENT_PROXY_CONFIG_SYMBOL } from './constants/node-agent-proxy-config-symbol.constant';

/**
 * The second line behind `refuseNodeProxyOptions`: an agent that Node has configured to send
 * requests to a proxy by any setting (today `proxyEnv`; a setting a later Node adds is not in that
 * list) is an exception at creation. Node keeps that proxy in an own property under a symbol
 * described as `kProxyConfig`, `null` when there is none. That symbol is Node's internal detail: if a
 * later Node renames it, this line goes quiet, and the list in `NODE_AGENT_PROXY_OPTIONS` still holds.
 */
export function refuseNodeProxyConfig(factory: string, agent: object): void {
  for (const symbol of Object.getOwnPropertySymbols(agent)) {
    if (symbol.description !== NODE_AGENT_PROXY_CONFIG_SYMBOL) {
      continue;
    }
    const config = (agent as Record<symbol, unknown>)[symbol];
    if (config !== null && config !== undefined) {
      throw new Error(
        `${factory}: Node has configured this agent to send requests to a proxy, and the guard would never ` +
          'check the target; for a proxy with the check on the target use createGuardedProxyAgents({ proxy })',
      );
    }
  }
}
