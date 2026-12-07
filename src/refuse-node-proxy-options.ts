import { NODE_AGENT_PROXY_OPTIONS } from './constants/node-agent-proxy-options.constant';

/**
 * Node's own proxy support in an agent is an exception at creation, like `socketPath` in the
 * connector: the guard cannot apply to a request that the proxy makes for the application (see
 * `NODE_AGENT_PROXY_OPTIONS`). A proxy with the check on the target is `createGuardedProxyAgents`.
 * An explicit `undefined` is the same as an absent setting: Node ignores it too.
 */
export function refuseNodeProxyOptions(factory: string, options: object): void {
  for (const key of NODE_AGENT_PROXY_OPTIONS) {
    if ((options as Record<string, unknown>)[key] !== undefined) {
      throw new Error(
        `${factory}: ${key} makes Node send the request to a proxy with the target as a string, ` +
          'and the guard never checks that target; for a proxy with the check on the target use ' +
          'createGuardedProxyAgents({ proxy })',
      );
    }
  }
}
