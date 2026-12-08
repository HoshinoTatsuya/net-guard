import type { LookupAddress } from 'node:dns';
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { type AddressInfo, isIP, type Socket } from 'node:net';

import type { ResolveAllAddresses } from '../types/resolve-all-addresses.type';
import { TLS_FIXTURE } from './tls-fixture';

/**
 * Loopback servers and a fake resolver for the allow rule specs. `s4` (127.0.0.1) and `s6` (::1)
 * listen on the SAME port number, so a check that let `::1` through where only 127.0.0.1 is allowed
 * would reach `s6`: a refusal is proven by zero connections at the server, not by "nothing listens".
 * `s4b` is 127.0.0.1 on a second port, `tls` is HTTPS on 127.0.0.1 with `TLS_FIXTURE`. Every response
 * carries `connection: close`, so each request opens (and checks) a new connection. `/redirect?to=URL`
 * answers 302 to that URL. The resolver answers from a table the spec can change (`answer`).
 */
export async function startAllowLab(): Promise<{
  readonly port: number;
  readonly portB: number;
  readonly tlsPort: number;
  readonly counts: Record<'s4' | 's6' | 's4b' | 'tls', number>;
  readonly seen: Array<{
    readonly server: string;
    readonly path: string;
    readonly headers: IncomingMessage['headers'];
  }>;
  readonly resolve: ResolveAllAddresses;
  answer(name: string, ...addresses: string[]): void;
  reset(): void;
  close(): Promise<void>;
}> {
  const counts = { s4: 0, s6: 0, s4b: 0, tls: 0 };
  const seen: Array<{ server: string; path: string; headers: IncomingMessage['headers'] }> = [];
  const sockets = new Set<Socket>();
  const handler =
    (server: keyof typeof counts) =>
    (req: IncomingMessage, res: ServerResponse): void => {
      seen.push({ server, path: req.url ?? '', headers: req.headers });
      const url = new URL(req.url ?? '/', 'http://lab');
      if (url.pathname === '/redirect') {
        res.writeHead(302, { location: url.searchParams.get('to') ?? '/', connection: 'close' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain', connection: 'close' });
      res.end(server);
    };
  const track = (server: keyof typeof counts) => (socket: Socket) => {
    counts[server]++;
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  };
  const listen = (server: Server, port: number, host: string) =>
    new Promise<number>((done, fail) => {
      server.once('error', fail);
      server.listen(port, host, () => {
        server.off('error', fail);
        done((server.address() as AddressInfo).port);
      });
    });
  const close = (server: Server) => new Promise<void>((done) => server.close(() => done()));

  const s4 = createHttpServer(handler('s4'));
  const s6 = createHttpServer(handler('s6'));
  s4.on('connection', track('s4'));
  s6.on('connection', track('s6'));
  let port = 0;
  // The same port number on both loopback addresses; another process may hold it on ::1, so retry.
  for (let attempt = 0; port === 0; attempt++) {
    const candidate = await listen(s4, 0, '127.0.0.1');
    try {
      await listen(s6, candidate, '::1');
      port = candidate;
    } catch (error) {
      await close(s4);
      if (attempt >= 20) {
        throw error;
      }
    }
  }
  const s4b = createHttpServer(handler('s4b'));
  s4b.on('connection', track('s4b'));
  const portB = await listen(s4b, 0, '127.0.0.1');
  const tls = createHttpsServer({ key: TLS_FIXTURE.key, cert: TLS_FIXTURE.cert }, handler('tls'));
  tls.on('connection', track('tls'));
  const tlsPort = await listen(tls, 0, '127.0.0.1');

  const DEFAULTS: Record<string, string[]> = {
    'models.internal': ['127.0.0.1'],
    'evil.test': ['127.0.0.1'],
    'flip.internal': ['127.0.0.1'],
    'mixed.internal': ['127.0.0.1', '::1'],
    'mapped.internal': ['::ffff:127.0.0.1'],
    'multi.internal': ['127.0.0.1'],
    'other.internal': ['::1'],
    'pub.test': ['127.0.0.1'],
  };
  const table = new Map<string, LookupAddress[]>();
  const answer = (name: string, ...addresses: string[]): void => {
    table.set(
      name,
      addresses.map((address) => ({ address, family: isIP(address) })),
    );
  };
  const reset = (): void => {
    counts.s4 = 0;
    counts.s6 = 0;
    counts.s4b = 0;
    counts.tls = 0;
    seen.length = 0;
    table.clear();
    for (const [name, addresses] of Object.entries(DEFAULTS)) {
      answer(name, ...addresses);
    }
  };
  reset();
  const resolve: ResolveAllAddresses = (hostname, _options, callback) => {
    setImmediate(() => {
      const addresses = table.get(hostname);
      if (addresses === undefined) {
        callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }), []);
        return;
      }
      callback(
        null,
        addresses.map((entry) => ({ ...entry })),
      );
    });
  };
  return {
    port,
    portB,
    tlsPort,
    counts,
    seen,
    resolve,
    answer,
    reset,
    async close() {
      for (const socket of sockets) {
        socket.destroy();
      }
      await Promise.all([close(s4), close(s6), close(s4b), close(tls)]);
    },
  };
}
