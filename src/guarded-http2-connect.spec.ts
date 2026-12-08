import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Http2Server, connect as http2Connect } from 'node:http2';
import { type AddressInfo, createConnection, createServer as createNetServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BlockedDestinationError } from './blocked-destination.error';
import { createGuardedHttp2Connect } from './guarded-http2-connect';
import type { ResolveAllAddresses } from './types/resolve-all-addresses.type';

/** http2 goes around the http(s) agents: the session guard against a real h2c server on loopback. */
describe('createGuardedHttp2Connect', () => {
  let server: Http2Server;
  let port = 0;
  let sessions = 0;
  /** Server connections: http2 close() waits for each one; one left over from a failed test would hold jest. */
  const sockets = new Set<Socket>();

  beforeAll(async () => {
    server = createServer();
    // TCP connections, not sessions: "no connection" is stronger than "no session".
    server.on('connection', (socket: Socket) => {
      sessions++;
      sockets.add(socket);
    });
    server.on('stream', (stream) => {
      stream.respond({ ':status': 200 });
      stream.end('ok');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise<void>((done) => server.close(() => done()));
  });

  beforeEach(() => {
    sessions = 0;
  });

  /** The session error (or "connected" if the session came up). */
  const outcome = (session: ReturnType<typeof http2Connect>) =>
    new Promise<Error | 'connected'>((done) => {
      session.once('error', (error) => done(error));
      session.once('connect', () => {
        session.close();
        done('connected');
      });
    });

  it('control: a plain http2.connect to 127.0.0.1 connects (the fixture works)', async () => {
    const session = http2Connect(`http://127.0.0.1:${port}`);
    // A full response to the request: the server has surely seen the connection before the counter check.
    const status = await new Promise<unknown>((done) => {
      const stream = session.request({ ':path': '/' });
      stream.on('response', (headers) => done(headers[':status']));
      stream.resume();
    });
    session.close();
    expect({ status, sessions }).toEqual({ status: 200, sessions: 1 });
  });

  /** An exception of the connect call (rejection by host form, literal, port). */
  const thrown = (run: () => unknown): unknown => {
    try {
      run();
      return 'no exception';
    } catch (error) {
      return error;
    }
  };

  it.each(['127.0.0.1', '[::1]', '[::ffff:127.0.0.1]'])(
    'literal %s: rejection by exception, no connection',
    async (host) => {
      const connect = createGuardedHttp2Connect({ allowedPorts: 'any' });
      const error = thrown(() => connect(`http://${host}:${port}`));
      await new Promise((done) => setImmediate(done));
      expect({ blocked: error instanceof BlockedDestinationError, sessions }).toEqual({
        blocked: true,
        sessions: 0,
      });
    },
  );

  it('a port outside the allowed ones is rejected (80/443 by default)', () => {
    const error = thrown(() => createGuardedHttp2Connect()(`https://api.example.com:${port}`));
    expect((error as BlockedDestinationError).stage).toBe('port');
  });

  it('name -> guarded lookup: an internal address is rejected; not found is a resolver error (the guard let it through)', async () => {
    const table: Record<string, string> = { 'evil.example': '127.0.0.1' };
    const resolve: ResolveAllAddresses = (hostname, _options, callback) => {
      const address = table[hostname];
      if (address === undefined) {
        callback(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }), []);
      } else {
        callback(null, [{ address, family: 4 }]);
      }
    };
    const connect = createGuardedHttp2Connect({ resolve, allowedPorts: 'any' });
    const evil = await outcome(connect(`http://evil.example:${port}`));
    const missing = await outcome(connect(`http://missing.example:${port}`));
    expect({
      evil: (evil as BlockedDestinationError).address,
      missing: (missing as NodeJS.ErrnoException).code,
      sessions,
    }).toEqual({ evil: '127.0.0.1', missing: 'ENOTFOUND', sessions: 0 });
  });

  it.each(['path', 'socketPath', 'socket'])(
    'session option %s is refused: no connection to a unix socket, the host check is not skipped',
    async (key) => {
      const directory = await mkdtemp(join(tmpdir(), 'ng-h2-'));
      const socketPath = join(directory, 'h2.sock');
      let unixConnections = 0;
      const unix = createNetServer((socket) => {
        unixConnections++;
        socket.destroy();
      });
      await new Promise<void>((done) => unix.listen(socketPath, done));
      const value = key === 'socket' ? createConnection(socketPath) : socketPath;
      let error: unknown = null;
      let session: ReturnType<ReturnType<typeof createGuardedHttp2Connect>> | null = null;
      try {
        session = createGuardedHttp2Connect()('https://example.com', { [key]: value } as never);
        session.on('error', () => undefined);
      } catch (caught) {
        error = caught;
      }
      // A connection made anyway shows up within a few event-loop turns.
      await new Promise((done) => setTimeout(done, 200));
      session?.destroy();
      if (typeof value !== 'string') {
        value.destroy();
      }
      await new Promise<void>((done) => unix.close(() => done()));
      await rm(directory, { recursive: true, force: true });
      expect({
        message: (error as Error | null)?.message ?? null,
        unixConnections: key === 'socket' ? unixConnections - 1 : unixConnections,
      }).toEqual({
        message: `createGuardedHttp2Connect: the session option ${key} connects without the host check; the guard does not apply to such a connection`,
        unixConnections: 0,
      });
    },
  );
});
