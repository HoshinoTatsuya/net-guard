import type { AgentOptions } from 'node:https';

import type { ConnectionGuardOptions } from '../connection-guard-options';

/** Settings of agents behind a proxy: the proxy, the target guard and the usual agent settings. */
export type GuardedProxyAgentOptions = Omit<AgentOptions, 'lookup' | 'proxyEnv'> &
  ConnectionGuardOptions & {
    /** An HTTP proxy with `CONNECT`: `http://[user:pass@]host:port`. The proxy itself is not checked by the guard: the caller sets it. */
    readonly proxy: string | URL;
    /** Tunnel wait, ms (default 10 000). */
    readonly proxyConnectTimeoutMs?: number;
  };
