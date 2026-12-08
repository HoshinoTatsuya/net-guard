import { compileProxyUrl } from './compile-proxy-url';
import { connectViaProxy } from './connect-via-proxy';
import { createConnectionGuard } from './connection-guard';
import { DEFAULT_PORT } from './constants/default-port.constant';
import { PROXY_TUNNEL } from './constants/proxy-tunnel.constant';
import { TIMER } from './constants/timer.constant';
import { requireInteger } from './require-integer';
import type { GuardedConnectOptions } from './types/guarded-connect-options.type';
import type { UndiciBuildConnector } from './types/undici-build-connector.type';
import type { UndiciConnector } from './types/undici-connector.type';

export type { GuardedConnectOptions } from './types/guarded-connect-options.type';
export type { UndiciBuildConnector } from './types/undici-build-connector.type';
export type { UndiciConnectCallback } from './types/undici-connect-callback.type';
export type { UndiciConnectOptions } from './types/undici-connect-options.type';
export type { UndiciConnector } from './types/undici-connector.type';

/**
 * An undici connector that does not connect to a non-public target in ANY
 * host form, including after a redirect. `fetch` follows a redirect itself,
 * and for a literal host (`http://169.254.169.254/`) `net` connects without
 * `lookup`: a single `connect: { lookup: guardedLookup }` is not enough, and a `302` to the metadata
 * address went through. Here every connection, the first one and the one after every
 * redirect, is checked by host and port before the socket, the name is resolved by
 * the guarded `lookup` (DNS rebinding is closed by the same DNS answer).
 *
 * `socketPath` in the `connect` settings is an exception at creation: undici
 * connects to a unix socket WITHOUT looking at the host, and the host check becomes meaningless.
 *
 * ```ts
 * import { Agent, buildConnector, fetch } from 'undici';
 * const dispatcher = new Agent({ connect: createGuardedConnect(buildConnector) });
 * await fetch(url, { dispatcher });
 * ```
 */
export function createGuardedConnect<C extends (options: never, callback: never) => unknown>(
  buildConnector: UndiciBuildConnector<C>,
  options: GuardedConnectOptions = {},
): C {
  const { connect, proxy, proxyConnectTimeoutMs, ...guardOptions } = options;
  for (const key of ['socketPath', 'path'] as const) {
    if (connect?.[key] !== undefined) {
      throw new Error(
        `createGuardedConnect: connect.${key} is a connection to a unix socket that bypasses the host check; ` +
          'the guard does not apply to such a connection',
      );
    }
  }
  // A typo in the policy or in the allow rules is an exception at creation, not on a request.
  const guard = createConnectionGuard(
    guardOptions,
    proxy === undefined ? 'undici' : 'proxy-tunnel',
    'createGuardedConnect',
  );
  // undici reads `lookup` only from the settings `buildConnector` was built with (the per-call
  // options carry hostname, protocol, port, servername…, never a lookup). So there is one base
  // connector per lookup an admission can return: the policy one and one per allow rule. The
  // boundary with the structural undici types: the settings and the connector are its shapes,
  // the package has no dependency on undici.
  const connectors = new Map(
    [guard.lookups.guarded, ...guard.lookups.rules].map((lookup) => [
      lookup,
      buildConnector({
        ...connect,
        lookup,
      } as never) as unknown as UndiciConnector,
    ]),
  );
  const proxyUrl = proxy === undefined ? null : compileProxyUrl(proxy);
  const tunnelTimeoutMs = requireInteger(
    'proxyConnectTimeoutMs',
    proxyConnectTimeoutMs ?? PROXY_TUNNEL.connectTimeoutMs,
    1,
    TIMER.maxDelayMs,
  );
  const guarded: UndiciConnector = (connectOptions, callback) => {
    const https = connectOptions.protocol === 'https:';
    const defaultPort = https ? DEFAULT_PORT.https : DEFAULT_PORT.http;
    const admission = guard.admit(
      https ? 'https:' : 'http:',
      connectOptions.hostname,
      connectOptions.port,
      defaultPort,
    );
    // A lookup without its connector cannot happen; if it did, refuse rather than connect unchecked.
    const base = admission.error === null ? connectors.get(admission.lookup) : undefined;
    if (admission.error !== null || base === undefined) {
      // Asynchronously, like a socket rejection: the caller does not expect the callback before the return.
      process.nextTick(
        callback,
        admission.error ?? new Error('createGuardedConnect: no connector for the admitted lookup'),
        null,
      );
      return null;
    }
    if (proxyUrl === null) {
      return base(connectOptions, callback);
    }
    const port = Number(connectOptions.port) || defaultPort;
    connectViaProxy(
      admission.lookup,
      proxyUrl,
      connectOptions.hostname,
      port,
      tunnelTimeoutMs,
      (tunnelError, socket) => {
        if (tunnelError !== null || socket === null) {
          callback(tunnelError, null);
        } else if (https) {
          // TLS to the target over the tunnel: the target name goes into SNI and the certificate check.
          base({ ...connectOptions, httpSocket: socket }, callback);
        } else {
          callback(null, socket);
        }
      },
    );
    return null;
  };
  return guarded as unknown as C;
}
