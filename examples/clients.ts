// Other clients: axios, got, node:http2, HTTP proxies; extra rules; audit and metrics.
import {
  createGuardedAxios,
  createGuardedGot,
  createGuardedHttp2Connect,
  createGuardedProxyAgents,
  netGuardStats,
  type OnBlocked,
} from '@hoshinotatsuya/net-guard';
import axios from 'axios';

const onBlocked: OnBlocked = (event) => console.warn('blocked', event.stage, event.target, event.reason);

// Your own internal networks and zones on top of the built-in lists (they can only narrow).
const policy = {
  extraBlockedSubnets: ['10.200.0.0/16', '2a02:6b8:c00::/40'],
  extraBlockedNameSuffixes: ['corp.example'],
  onBlocked,
};

// axios: an instance that connects only through the guarded agents, whatever a request passes.
export const api = createGuardedAxios(
  axios,
  { ...policy, timeoutMs: 10_000 },
  { baseURL: 'https://api.example.com' },
);

// got is ESM-only: pass the got you import (`import got from 'got'`); the same holds per request.
export const guardedGot = <G>(got: { extend(...options: object[]): G }) =>
  createGuardedGot(got, policy, { retry: { limit: 0 } });

// node:http2 bypasses http(s) agents: use the guarded connect.
const connect = createGuardedHttp2Connect({ ...policy, allowedPorts: [443, 8443] });
export const openSession = (authority: string) => connect(authority);

// Behind an HTTP proxy: the target is checked, the proxy gets CONNECT to the checked address literal.
export const proxied = createGuardedProxyAgents({ proxy: 'http://proxy.example:3128', ...policy });

export function metrics(): void {
  const stats = netGuardStats();
  console.log(stats.blocked, stats.systemLookups);
}
