import type { ClientRequestArgs } from 'node:http';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { isIP } from 'node:net';
import type { Duplex } from 'node:stream';
import { connect as tlsConnect } from 'node:tls';

import { compileProxyUrl } from './compile-proxy-url';
import { connectViaProxy } from './connect-via-proxy';
import { createConnectionGuard } from './connection-guard';
import { DEFAULT_PORT } from './constants/default-port.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import { PROXY_TUNNEL } from './constants/proxy-tunnel.constant';
import { TIMER } from './constants/timer.constant';
import { refuseNodeProxyConfig } from './refuse-node-proxy-config';
import { refuseNodeProxyOptions } from './refuse-node-proxy-options';
import { requireInteger } from './require-integer';
import { splitGuardOptions } from './split-guard-options';
import type { GuardedProxyAgentOptions } from './types/guarded-proxy-options.type';

/**
 * A pair of `http`/`https` agents that go through an HTTP proxy WITHOUT moving
 * the check from the target to the proxy. The usual proxy setting (`HTTP_PROXY` in axios,
 * undici `ProxyAgent`) connects to the proxy, and the guard sees only its address:
 * the target goes to the proxy as a string, and nobody checks it. Here the target is checked
 * (host, port, all addresses from DNS), and the proxy receives `CONNECT` to the checked
 * address literal; TLS to the target goes over the tunnel, with the target name in SNI.
 *
 * ```ts
 * const agents = createGuardedProxyAgents({ proxy: 'http://proxy.corp.example:3128' });
 * axios.get(url, { httpAgent: agents.http, httpsAgent: agents.https, proxy: false });
 * ```
 *
 * Plain HTTP also goes through a tunnel (`CONNECT address:80`): a proxy that allows
 * CONNECT only to 443 rejects such requests, and that shows up as the error
 * `ERR_NET_GUARD_PROXY_TUNNEL_FAILED`, not as a silent bypass.
 */
export function createGuardedProxyAgents(options: GuardedProxyAgentOptions): {
  readonly http: HttpAgent;
  readonly https: HttpsAgent;
} {
  // Node's own proxy (`proxyEnv`) on top of the tunnel would send the request to a second proxy unchecked.
  refuseNodeProxyOptions('createGuardedProxyAgents', options);
  const { proxy, proxyConnectTimeoutMs, ...rest } = options;
  const proxyUrl = compileProxyUrl(proxy);
  const timeoutMs = requireInteger(
    'proxyConnectTimeoutMs',
    proxyConnectTimeoutMs ?? PROXY_TUNNEL.connectTimeoutMs,
    1,
    TIMER.maxDelayMs,
  );
  const { guard: guardOptions, rest: agentOptions } = splitGuardOptions(rest);
  const guard = createConnectionGuard(guardOptions, 'proxy-tunnel', 'createGuardedProxyAgents');

  const tunnel = (
    options: ClientRequestArgs,
    callback: ((err: Error | null, stream: Duplex) => void) | undefined,
    tls: boolean,
  ): Duplex => {
    // The tunnel is asynchronous: the socket exists only after the proxy response. Without
    // a callback there is nobody to hand it to: previously the call returned undefined and still
    // opened a tunnel that stayed hanging, owned by nobody.
    if (typeof callback !== 'function') {
      throw new TypeError(
        'createGuardedProxyAgents: createConnection without a callback is not supported: a tunnel through a proxy ' +
          'is asynchronous, the socket is handed over only through the callback (that is how http.Agent calls it)',
      );
    }
    const deliver = callback as (error: Error | null, socket: Duplex | null) => void;
    const host = options.host || 'localhost';
    const defaultPort = tls ? DEFAULT_PORT.https : DEFAULT_PORT.http;
    // Allow rules apply to the tunnel target (`tls` = https), never to the proxy itself.
    const admission = options.path
      ? { error: guard.refuseSocketPath(options.path) }
      : guard.admit(tls ? 'https:' : 'http:', host, options.port, defaultPort);
    const refused = admission.error;
    if (refused !== null) {
      // A rejection before I/O is asynchronous, like a socket rejection: the agent does not expect the callback before the return.
      process.nextTick(deliver, refused, null);
      return undefined as unknown as Duplex;
    }
    // The decided port: an invalid one was refused above, it never becomes the default one.
    const { port } = admission;
    // The tunnel callback is asynchronous anyway (the proxy response). The socket is handed over IMMEDIATELY, without
    // nextTick: between the handover and the caller subscribing to 'error' there must be no
    // turn in which an already read connection reset fires into nowhere.
    connectViaProxy(admission.lookup, proxyUrl, host, port, timeoutMs, (error, socket) => {
      if (error !== null || socket === null) {
        deliver(error, null);
        return;
      }
      if (!tls) {
        deliver(null, socket);
        return;
      }
      const name =
        (options as { servername?: string }).servername || host.replace(IP_ADDRESS_SYNTAX.brackets, '$1');
      const secure = tlsConnect({
        ...(options as Record<string, unknown>),
        socket,
        ...(isIP(name) === 0 ? { servername: name } : {}),
      });
      deliver(null, secure);
    });
    return undefined as unknown as Duplex;
  };

  class ProxyHttpAgent extends HttpAgent {
    override createConnection(
      connectOptions: ClientRequestArgs,
      callback?: (err: Error | null, stream: Duplex) => void,
    ): Duplex {
      return tunnel(connectOptions, callback, false);
    }
  }
  class ProxyHttpsAgent extends HttpsAgent {
    override createConnection(
      connectOptions: ClientRequestArgs,
      callback?: (err: Error | null, stream: Duplex) => void,
    ): Duplex {
      return tunnel(connectOptions, callback, true);
    }
  }
  const agents = {
    http: new ProxyHttpAgent(agentOptions),
    https: new ProxyHttpsAgent(agentOptions),
  };
  refuseNodeProxyConfig('createGuardedProxyAgents', agents.http);
  refuseNodeProxyConfig('createGuardedProxyAgents', agents.https);
  return agents;
}
