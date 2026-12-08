import { type ClientHttp2Session, createServer, type Http2Server } from 'node:http2';
import type { AddressInfo, Socket } from 'node:net';

import { BlockedDestinationError } from './blocked-destination.error';
import { createAllowRules } from './create-allow-rules';
import { createGuardedHttp2Connect } from './guarded-http2-connect';
import type { AllowedEvent } from './types/allowed-event.type';
import type { ResolveAllAddresses } from './types/resolve-all-addresses.type';

/** Allow rules in http2 sessions (h2c) against servers on 127.0.0.1 and ::1 with the same port number. */
describe('allow rules through createGuardedHttp2Connect', () => {
  let v4: Http2Server;
  let v6: Http2Server;
  let port = 0;
  const connections = { v4: 0, v6: 0 };
  const sockets = new Set<Socket>();
  let table: Record<string, string> = {};
  const resolve: ResolveAllAddresses = (hostname, _options, callback) => {
    const address = table[hostname];
    setImmediate(() =>
      address === undefined
        ? callback(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }), [])
        : callback(null, [{ address, family: address.includes(':') ? 6 : 4 }]),
    );
  };

  const serve = (name: 'v4' | 'v6') => {
    const server = createServer();
    server.on('connection', (socket: Socket) => {
      connections[name]++;
      sockets.add(socket);
    });
    server.on('stream', (stream) => {
      stream.respond({ ':status': 200 });
      stream.end(name);
    });
    return server;
  };

  beforeAll(async () => {
    v4 = serve('v4');
    v6 = serve('v6');
    for (let attempt = 0; port === 0; attempt++) {
      await new Promise<void>((done) => v4.listen(0, '127.0.0.1', done));
      const candidate = (v4.address() as AddressInfo).port;
      try {
        await new Promise<void>((done, fail) => {
          v6.once('error', fail);
          v6.listen(candidate, '::1', () => done());
        });
        port = candidate;
      } catch (error) {
        await new Promise<void>((done) => v4.close(() => done()));
        if (attempt > 20) {
          throw error;
        }
      }
    }
  });
  afterAll(async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    await Promise.all([v4, v6].map((server) => new Promise<void>((done) => server.close(() => done()))));
  });
  beforeEach(() => {
    connections.v4 = 0;
    connections.v6 = 0;
    table = { 'models.internal': '127.0.0.1', 'evil.test': '127.0.0.1' };
  });

  /** The body of one request, or the session error. */
  const fetchBody = (session: ClientHttp2Session) =>
    new Promise<string>((done) => {
      session.once('error', (error) =>
        done(
          error instanceof BlockedDestinationError
            ? `blocked ${error.stage} ${error.rule ?? '-'}`
            : String(error),
        ),
      );
      const stream = session.request({ ':path': '/' });
      stream.on('error', () => undefined);
      let body = '';
      stream.on('data', (chunk) => {
        body += chunk;
      });
      stream.on('end', () => {
        session.close();
        done(`200 ${body}`);
      });
    });

  it('#24 a rule admits its h2c origin; after the name moves to ::1 the session errors rule-address', async () => {
    const events: AllowedEvent[] = [];
    const connect = createGuardedHttp2Connect({
      resolve,
      allow: createAllowRules([
        { origin: `http://models.internal:${port}`, addresses: ['127.0.0.1'], label: 'models' },
      ]),
      onAllowedByRule: (event) => events.push(event),
    });
    await expect(fetchBody(connect(`http://models.internal:${port}`))).resolves.toBe('200 v4');
    table['models.internal'] = '::1';
    await expect(fetchBody(connect(`http://models.internal:${port}`))).resolves.toBe(
      'blocked rule-address models',
    );
    expect({ connections, via: events.map((event) => event.via) }).toEqual({
      connections: { v4: 1, v6: 0 },
      via: ['http2'],
    });
  });

  it('another name of the allowed address and a near miss are refused, nothing connects', async () => {
    const connect = createGuardedHttp2Connect({
      resolve,
      allowedPorts: 'any',
      allow: createAllowRules([
        { origin: `http://models.internal:${port}`, addresses: ['127.0.0.1'], label: 'models' },
      ]),
    });
    await expect(fetchBody(connect(`http://evil.test:${port}`))).resolves.toBe('blocked address -');
    let thrown: unknown;
    try {
      connect(`https://models.internal:${port}`);
    } catch (error) {
      thrown = error;
    }
    expect({
      nearMiss: thrown instanceof BlockedDestinationError ? [thrown.stage, thrown.rule] : thrown,
      connections,
    }).toEqual({ nearMiss: ['host', 'models'], connections: { v4: 0, v6: 0 } });
  });
});
