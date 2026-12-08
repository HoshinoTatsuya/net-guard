/**
 * Allow rules are enforced only where the connection is made (agents, the undici connector or
 * dispatcher, http2, the proxy agents). A function that only judges a host, a URL or an address
 * cannot honour them, so `allow` (or `onAllowedByRule`) passed to it is an exception, not a silently
 * ignored option that reads as "this check knows my rules".
 */
export function refuseAllowOption(options: unknown, where: string, instead: string): void {
  if (typeof options !== 'object' || options === null) {
    return;
  }
  for (const key of ['allow', 'onAllowedByRule'] as const) {
    if ((options as Record<string, unknown>)[key] !== undefined) {
      throw new Error(`${where}: ${key} is not an option here; ${instead}`);
    }
  }
}
