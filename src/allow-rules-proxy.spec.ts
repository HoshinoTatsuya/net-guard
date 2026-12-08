import { createServer, get, type IncomingMessage, type Server } from 'node:http';
import { type AddressInfo, isIP, connect as netConnect, type Socket } from 'node:net';

import * as undici from 'undici';

import { BlockedDestinationError } from './blocked-destination.error';
import type { ConnectionGuardOptions } from './connection-guard-options';
import { createAllowRules } from './create-allow-rules';
import { createGuardedConnect } from './guarded-connect';
import { createGuardedProxyAgents } from './guarded-proxy-agents';
import { startAllowLab } from './testing/allow-lab';
import type { AllowedEvent } from './types/allowed-event.type';

/**
 * Allow rules apply to the TUNNEL TARGET, never to the proxy: the proxy receives `CONNECT` to the
 * literal the rule's lookup checked. The fixture proxy opens a tunnel to whatever loopback literal it is
 * asked for and records every CONNECT line; anything else it refuses, so nothing leaves the machine.
 */
type Lab = Awaited<ReturnType<typeof startAllowLab>>;

const outcome = (error: unknown): string => {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    if (current instanceof BlockedDestinationError) {
      return `blocked ${current.stage} ${current.rule ?? '-'}`;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return `error ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`;
};

describe('allow rules through a CONNECT proxy', () => {
  let lab: Lab;
  let proxy: Server;
  let proxyPort = 0;
  let connects: string[] = [];
  const sockets = new Set<Socket>();
  const track = (socket: Socket): void => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  };

  beforeAll(async () => {
    lab = await startAllowLab();
    proxy = createServer((_req, res) => {
      res.statusCode = 405;
      res.end();
    });
    proxy.on('connection', track);
    proxy.on('connect', (req: IncomingMessage, client: Socket) => {
      const target = req.url ?? '';
      connects.push(target);
      const url = new URL(`http://${target}`);
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (!['127.0.0.1', '::1'].includes(host) || isIP(host) === 0) {
        client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
        return;
      }
      const upstream = netConnect(Number(url.port), host, () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        track(upstream);
        upstream.pipe(client);
        client.pipe(upstream);
      });
      upstream.on('error', () => client.destroy());
      client.on('error', () => upstream.destroy());
    });
    await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done));
    proxyPort = (proxy.address() as AddressInfo).port;
  });
  afterAll(async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise<void>((done) => proxy.close(() => done()));
    await lab.close();
  });
  beforeEach(() => {
    lab.reset();
    connects = [];
  });
  afterEach(() => {
    for (const socket of sockets) {
      socket.destroy();
    }
  });

  const viaAgents = (options: ConnectionGuardOptions) => {
    const agents = createGuardedProxyAgents({ ...options, proxy: `http://127.0.0.1:${proxyPort}` });
    return (url: string) =>
      new Promise<string>((done) => {
        get(url, { agent: agents.http }, (response) => {
          let body = '';
          response.on('data', (chunk) => {
            body += chunk;
          });
          response.on('end', () => done(`${response.statusCode} ${body}`));
        }).on('error', (error) => done(outcome(error)));
      });
  };
  const viaConnector = (options: ConnectionGuardOptions) => {
    const dispatcher = new undici.Agent({
      connect: createGuardedConnect(undici.buildConnector, {
        ...options,
        proxy: `http://127.0.0.1:${proxyPort}`,
      }),
    });
    return async (url: string) => {
      try {
        const response = await undici.fetch(url, { dispatcher, redirect: 'manual' });
        return `${response.status} ${await response.text()}`;
      } catch (error) {
        return outcome(error);
      } finally {
        await dispatcher.close();
      }
    };
  };

  describe.each([
    ['proxy agents', viaAgents],
    ['undici connector with proxy', viaConnector],
  ])('%s', (_name, client) => {
    it('#22 the proxy gets CONNECT to the literal the rule checked; another name gets no CONNECT', async () => {
      const events: AllowedEvent[] = [];
      const allow = createAllowRules([
        { origin: `http://models.internal:${lab.port}`, addresses: ['127.0.0.1'], label: 'models' },
      ]);
      const options = {
        resolve: lab.resolve,
        allow,
        onAllowedByRule: (event: AllowedEvent) => events.push(event),
      };
      await expect(client(options)(`http://models.internal:${lab.port}/`)).resolves.toBe('200 s4');
      expect({ connects, via: events.map((event) => event.via) }).toEqual({
        connects: [`127.0.0.1:${lab.port}`],
        via: ['proxy-tunnel'],
      });
      connects = [];
      await expect(
        client({ ...options, allowedPorts: 'any' })(`http://evil.test:${lab.port}/`),
      ).resolves.toBe('blocked address -');
      expect({ connects, s4: lab.counts.s4 }).toEqual({ connects: [], s4: 1 });
    });

    it('#22b the allowed name re-pointed elsewhere gets no CONNECT (rule-address)', async () => {
      const allow = createAllowRules([
        { origin: `http://flip.internal:${lab.port}`, addresses: ['127.0.0.1'], label: 'flip' },
      ]);
      lab.answer('flip.internal', '::1');
      await expect(
        client({ resolve: lab.resolve, allow })(`http://flip.internal:${lab.port}/`),
      ).resolves.toBe('blocked rule-address flip');
      expect({ connects, s6: lab.counts.s6 }).toEqual({ connects: [], s6: 0 });
    });

    it('#23 a rule naming the proxy origin admits nothing behind it', async () => {
      const allow = createAllowRules([{ origin: `http://127.0.0.1:${proxyPort}`, label: 'proxy' }]);
      await expect(
        client({ resolve: lab.resolve, allow })(`http://models.internal:${lab.port}/`),
      ).resolves.toBe('blocked host -');
      expect({ connects, s4: lab.counts.s4 }).toEqual({ connects: [], s4: 0 });
    });
  });
});
