import { createServer, get, type Server } from 'node:http';
import {
  type AddressInfo,
  createServer as createNetServer,
  type Server as NetServer,
  Socket,
} from 'node:net';

import { buildConnector } from 'undici';

import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { createGuardedConnect } from './guarded-connect';
import { createGuardedProxyAgents } from './guarded-proxy-agents';
import { openProxyTunnel } from './open-proxy-tunnel';
import type { ResolveAllAddresses } from './types/resolve-all-addresses.type';
import type { UndiciConnector } from './types/undici-connector.type';

/**
 * A CONNECT tunnel against a proxy fixture on loopback that behaves according to
 * the given mode. The target is a public literal: the proxy does not connect to it, it writes the
 * target's answer itself (or leads the tunnel to the fixture server).
 */
type ProxyMode = 'pipe' | 'extra' | 'refuse-v6' | 'close-silently';

describe('tunnel through a proxy: bytes after the header, address fallback, a call without a callback', () => {
  let target: Server;
  let targetPort = 0;
  let proxy: NetServer;
  let proxyPort = 0;
  let mode: ProxyMode = 'pipe';
  let connects: string[] = [];
  const sockets = new Set<Socket>();
  const track = (socket: Socket): void => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  };

  beforeAll(async () => {
    target = createServer((req, res) => res.end(`target: ${req.headers.host}`));
    target.on('connection', track);
    await new Promise<void>((done) => target.listen(0, '127.0.0.1', done));
    targetPort = (target.address() as AddressInfo).port;
    proxy = createNetServer((client) => {
      track(client);
      client.on('error', () => undefined);
      let head = '';
      const onData = (chunk: Buffer): void => {
        head += chunk.toString('latin1');
        if (!head.includes('\r\n\r\n')) {
          return;
        }
        client.removeListener('data', onData);
        const requested = /^CONNECT (\S+)/.exec(head)?.[1] ?? '';
        connects.push(requested);
        if (mode === 'extra') {
          // The tunnel answer and the first target bytes in ONE write: a target that speaks first.
          client.write('HTTP/1.1 200 Connection Established\r\n\r\nHELLO-FROM-TARGET\n');
        } else if (mode === 'close-silently') {
          client.end();
        } else if (mode === 'refuse-v6' && requested.startsWith('[')) {
          client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
        } else {
          const upstream = new Socket();
          track(upstream);
          upstream.on('error', () => client.destroy());
          upstream.connect(targetPort, '127.0.0.1', () => {
            client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            upstream.pipe(client);
            client.pipe(upstream);
          });
        }
      };
      client.on('data', onData);
    });
    await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done));
    proxyPort = (proxy.address() as AddressInfo).port;
  });

  afterEach(() => {
    for (const socket of sockets) {
      socket.destroy();
    }
  });

  afterAll(async () => {
    await new Promise<void>((done) => proxy.close(() => done()));
    await new Promise<void>((done) => target.close(() => done()));
  });

  beforeEach(() => {
    connects = [];
    mode = 'pipe';
  });

  const proxyUrl = () => `http://127.0.0.1:${proxyPort}`;
  const TABLE: Record<string, Array<{ address: string; family: number }>> = {
    'public.example': [{ address: '93.184.216.34', family: 4 }],
    'dual.example': [
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
      { address: '93.184.216.34', family: 4 },
    ],
  };
  const resolve: ResolveAllAddresses = (hostname, _options, callback) => {
    const addresses = TABLE[hostname];
    callback(
      addresses === undefined ? Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }) : null,
      addresses ?? [],
    );
  };
  const request = (url: string, agent: unknown) =>
    new Promise<string>((done) => {
      get(url, { agent: agent as never }, (response) => {
        let body = '';
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => done(`${response.statusCode} ${body}`));
      }).on('error', (error: NodeJS.ErrnoException) => done(`error ${error.code}`));
    });

  /**
   * A safety fuse: the previous implementation returned the bytes after the header with
   * `unshift` straight into its own 'data' handler, an endless synchronous loop.
   * Without the fuse such a test would not fail but would hang the whole jest process
   * (the test timeout does not fire, the event loop is busy).
   */
  const guardAgainstReentry = (): (() => number) => {
    const original = Socket.prototype.unshift;
    let calls = 0;
    jest.spyOn(Socket.prototype, 'unshift').mockImplementation(function (this: Socket, ...args) {
      calls++;
      if (calls > 5) {
        throw new Error('unshift re-entered the tunnel handler: endless loop');
      }
      return original.apply(this, args as Parameters<typeof original>);
    });
    return () => calls;
  };

  it('target bytes in the same packet as the CONNECT answer reach a caller that subscribes NOT right away; no looping', async () => {
    mode = 'extra';
    const unshiftCalls = guardAgainstReentry();
    const outcome = await new Promise<{ received: string; error: string | null }>((done) => {
      openProxyTunnel(new URL(proxyUrl()), '93.184.216.34', 80, 2_000, (error, socket) => {
        if (error !== null || socket === null) {
          done({ received: '', error: String(error) });
          return;
        }
        // Like a library that attaches its parser on the next event loop turn.
        setImmediate(() => {
          let received = '';
          socket.on('data', (chunk: Buffer) => {
            received += chunk.toString('latin1');
            if (received.includes('\n')) {
              socket.destroy();
              done({ received, error: null });
            }
          });
        });
      });
    });
    expect({ ...outcome, unshiftCalls: unshiftCalls() }).toEqual({
      received: 'HELLO-FROM-TARGET\n',
      error: null,
      unshiftCalls: 1,
    });
  });

  it('the same through the undici connector (subscription synchronously in the callback)', async () => {
    mode = 'extra';
    guardAgainstReentry();
    const connector = createGuardedConnect(buildConnector, {
      proxy: proxyUrl(),
      resolve,
    }) as unknown as UndiciConnector;
    const received = await new Promise<string>((done) => {
      connector(
        { hostname: 'public.example', host: 'public.example', protocol: 'http:', port: '' } as never,
        (error, connected) => {
          const socket = connected as Socket | null | undefined;
          if (error !== null || socket === null || socket === undefined) {
            done(`error ${String(error)}`);
            return;
          }
          let data = '';
          socket.on('data', (chunk: Buffer) => {
            data += chunk.toString('latin1');
            if (data.includes('\n')) {
              socket.destroy();
              done(data);
            }
          });
        },
      );
    });
    expect({ received, connects }).toEqual({
      received: 'HELLO-FROM-TARGET\n',
      connects: ['93.184.216.34:80'],
    });
  });

  it('the proxy refused the tunnel to the first address (IPv6): the next address of the same answer is used, the request passes', async () => {
    mode = 'refuse-v6';
    const agents = createGuardedProxyAgents({ proxy: proxyUrl(), resolve });
    // The proxy in refuse-v6 mode leads the tunnel to the fixture server for IPv4.
    const result = await request('http://dual.example/', agents.http);
    expect({ result, connects }).toEqual({
      result: '200 target: dual.example',
      connects: ['[2606:2800:220:1:248:1893:25c8:1946]:80', '93.184.216.34:80'],
    });
  });

  it('the proxy closed the connection without an answer: an immediate rejection, no address fallback (the target is not the problem)', async () => {
    mode = 'close-silently';
    const agents = createGuardedProxyAgents({ proxy: proxyUrl(), resolve });
    const result = await request('http://dual.example/', agents.http);
    expect({ result, connects }).toEqual({
      result: `error ${NET_GUARD_ERROR_CODE.proxyTunnelFailed}`,
      connects: ['[2606:2800:220:1:248:1893:25c8:1946]:80'],
    });
  });

  it('createConnection without a callback is a TypeError, and the tunnel is NOT opened (previously undefined and an orphan tunnel)', async () => {
    const agents = createGuardedProxyAgents({ proxy: proxyUrl(), resolve });
    const thrown = (() => {
      try {
        return agents.http.createConnection({ host: 'public.example', port: 80 } as never);
      } catch (error) {
        return error;
      }
    })();
    // A tunnel, had it opened, would have reached the proxy within this turn.
    await new Promise((done) => setTimeout(done, 100));
    expect({ thrown: thrown instanceof TypeError, connects }).toEqual({ thrown: true, connects: [] });
  });
});
