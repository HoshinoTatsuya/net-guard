import type { ConnectionGuardOptions } from '../connection-guard-options';

export interface GuardedConnectOptions extends ConnectionGuardOptions {
  /**
   * `buildConnector` settings (TLS, `timeout`, `keepAlive`…); `lookup` in them
   * is replaced with the guarded one, `socketPath` is the exception.
   */
  readonly connect?: Record<string, unknown>;
  /**
   * An HTTP proxy with `CONNECT` (`http://[user:pass@]host:port`) instead of undici
   * `ProxyAgent`, which moves the check from the target to the proxy. The target
   * is checked, the proxy receives `CONNECT` to the checked address literal.
   */
  readonly proxy?: string | URL;
  /** Tunnel wait through the proxy, ms (default 10 000). */
  readonly proxyConnectTimeoutMs?: number;
}
