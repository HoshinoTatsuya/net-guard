import type { SecureClientSessionOptions } from 'node:http2';
import { connect as http2Connect } from 'node:http2';
import { isIP, connect as netConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

import { createConnectionGuard } from './connection-guard';
import type { ConnectionGuardOptions } from './connection-guard-options';
import { DEFAULT_PORT } from './constants/default-port.constant';
import { HTTP2_SOCKET_OPTIONS } from './constants/http2-socket-options.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import type { GuardedHttp2Connect } from './types/guarded-http2-connect.type';

export type { GuardedHttp2Connect } from './types/guarded-http2-connect.type';

/**
 * An `http2.connect` that does not connect to a non-public target: `node:http2`
 * clients go around the `http(s)` agents, and `net` connects an address literal (`https://[::1]/`)
 * without lookup. Here the session host and port are checked before the socket,
 * the name is resolved by the guarded lookup (DNS rebinding is closed by the same DNS answer).
 * A rejection by host form, literal or port is a `BlockedDestinationError`
 * thrown from the call; a name resolved to an internal address is an `'error'`
 * of the session with the same rejection. There is no connection in either case.
 *
 * ```ts
 * const connect = createGuardedHttp2Connect({ extraBlockedSubnets: ['10.200.0.0/16'] });
 * const session = connect('https://api.example.com');
 * ```
 *
 * An http2 session is one TCP connection for all its requests, so the check per
 * session is the check per request: `session.request({ ':authority': '10.0.0.1' })`
 * goes over the same connection to the already checked server, not to 10.0.0.1
 * (measured: one connection at the server for requests with different `:authority`).
 * The `node:http2` client does not coalesce connections (`ORIGIN`, a shared certificate):
 * a new target means a new call, and it is checked. What the guard does not see is what
 * the checked server itself does with a foreign `:authority` (a reverse proxy behind it);
 * the same holds for `Host` in HTTP/1.1.
 *
 * `path`, `socketPath` or `socket` in the session options is an exception from the call: they
 * would connect to a unix socket or reuse an open socket without the host check.
 */
export function createGuardedHttp2Connect(options: ConnectionGuardOptions = {}): GuardedHttp2Connect {
  const guard = createConnectionGuard(options, 'http2', 'createGuardedHttp2Connect');
  return (authority, sessionOptions = {}, listener) => {
    // One copy, read once: the keys checked below are the keys the session is built with.
    const session: Record<string, unknown> = { ...sessionOptions };
    // These options reach `tls.connect` through the connection options and connect it to a unix
    // socket (`path`) or wrap an already open socket (`socket`): the host, the lookup and the
    // allow rules would never be consulted.
    for (const key of HTTP2_SOCKET_OPTIONS) {
      if (session[key] !== undefined) {
        throw new Error(
          `createGuardedHttp2Connect: the session option ${key} connects without the host check; ` +
            'the guard does not apply to such a connection',
        );
      }
    }
    const url = authority instanceof URL ? authority : new URL(authority);
    const https = url.protocol === 'https:';
    const defaultPort = https ? DEFAULT_PORT.https : DEFAULT_PORT.http;
    // Scheme, host form, literal and port are known before the session: the rejection is an exception
    // here. Only http: and https: are admitted (Node's http2.connect with createConnection takes any
    // scheme, and `wss://` used to become plain TCP on port 80).
    // A stub socket with an error does not work: the http2 session manages to emit 'connect'.
    const admission = guard.admit(url.protocol, url.hostname, url.port, defaultPort);
    if (admission.error !== null) {
      throw admission.error;
    }
    // The policy lookup, or the one bound to the allow rule that named the origin.
    // The decided port: `:0` was refused above instead of becoming 443.
    const { lookup, port } = admission;
    const host = url.hostname.replace(IP_ADDRESS_SYNTAX.brackets, '$1');
    return http2Connect(
      url,
      {
        ...session,
        // The name is resolved by the guarded lookup: an internal address gives a session 'error' before connecting.
        createConnection: (_url: URL, connectOptions: SecureClientSessionOptions) =>
          https
            ? tlsConnect({
                ...connectOptions,
                host,
                port,
                // SNI is only a name; an address literal has none.
                ...(isIP(host) === 0 ? { servername: host } : {}),
                ALPNProtocols: ['h2'],
                lookup,
              })
            : netConnect({ host, port, lookup }),
      },
      listener,
    );
  };
}
