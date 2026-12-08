import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, Agent as HttpAgent, request as httpRequest, type Server } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import axios, { type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';

import { BlockedDestinationError } from './blocked-destination.error';
import type { ConnectionGuardOptions } from './connection-guard-options';
import { NET_GUARD_DEFAULTS } from './constants/net-guard-defaults.constant';
import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { createAllowRules } from './create-allow-rules';
import { createGuardedAxios } from './guarded-axios';
import { startAllowLab } from './testing/allow-lab';
import { TLS_FIXTURE } from './testing/tls-fixture';

/**
 * Real axios (the devDependency) against loopback servers. Every per-request option with which axios
 * 1.21.1 connected around the guarded agents of `axios.create(settings)` (0.10.0's `guardedAxiosConfig`):
 * the guarded instance refuses it before connecting, and NO lab server sees a connection. The servers
 * answer `connection: close`, so a request that reached one cannot hide in a reused connection.
 */
type Lab = Awaited<ReturnType<typeof startAllowLab>>;

/** The client under test, in one place. */
const guardedClient = (options: ConnectionGuardOptions & { timeoutMs?: number }): AxiosInstance =>
  createGuardedAxios(axios, options);

let lab: Lab;
let options: ConnectionGuardOptions;
let socketDir: string;
let unixServer: Server;
let unixConnections = 0;

beforeAll(async () => {
  lab = await startAllowLab();
  socketDir = mkdtempSync(join(tmpdir(), 'net-guard-axios-'));
  unixServer = createServer((_req, res) => res.end('unix'));
  unixServer.on('connection', () => unixConnections++);
  await new Promise<void>((done) => unixServer.listen(join(socketDir, 's.sock'), done));
});

afterAll(async () => {
  await lab.close();
  await new Promise<void>((done) => unixServer.close(() => done()));
  rmSync(socketDir, { recursive: true, force: true });
});

beforeEach(() => {
  lab.reset();
  unixConnections = 0;
  options = {
    allow: createAllowRules([
      { origin: `http://models.internal:${lab.port}`, addresses: ['127.0.0.1'], label: 'models' },
    ]),
    resolve: lab.resolve,
    allowedPorts: 'any',
  };
});

/** The code anywhere in the cause chain: axios wraps the agent's error, follow-redirects wraps a hook's. */
const codeOf = (error: unknown): string => {
  for (let e: unknown = error; e instanceof Error; e = (e as { cause?: unknown }).cause) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code?.startsWith('ERR_NET_GUARD')) {
      return code;
    }
  }
  return `other: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`;
};
const attempt = async (run: () => Promise<{ status: number }>): Promise<string> => {
  try {
    return `answered ${(await run()).status}`;
  } catch (error) {
    return codeOf(error);
  }
};
const reached = () => lab.counts.s4 + lab.counts.s6 + lab.counts.s4b + lab.counts.tls + unixConnections;

describe('createGuardedAxios with real axios: no per-request option opens an unguarded connection', () => {
  const victim = () => `http://127.0.0.1:${lab.portB}/`;
  const secureVictim = () => `https://127.0.0.1:${lab.tlsPort}/`;
  const redirect = () => `http://models.internal:${lab.port}/redirect?to=${encodeURIComponent(victim())}`;
  const CLIENT_OPTION = NET_GUARD_ERROR_CODE.clientOption;

  it.each<[string, (client: AxiosInstance) => Promise<{ status: number }>]>([
    ['httpVersion: 2', (c) => c.get(victim(), { httpVersion: 2 })],
    ["httpVersion: '2'", (c) => c.get(victim(), { httpVersion: '2' as never })],
    [
      'httpVersion: 2 over https',
      (c) => c.get(secureVictim(), { httpVersion: 2, http2Options: { ca: TLS_FIXTURE.cert } }),
    ],
    ['another httpAgent', (c) => c.get(victim(), { httpAgent: new HttpAgent() })],
    ['httpAgent: null (Node global agent)', (c) => c.get(victim(), { httpAgent: null })],
    ['httpAgent: false', (c) => c.get(victim(), { httpAgent: false })],
    [
      'another httpsAgent',
      (c) => c.get(secureVictim(), { httpsAgent: new HttpsAgent({ ca: TLS_FIXTURE.cert }) }),
    ],
    ["adapter: 'fetch'", (c) => c.get(victim(), { adapter: 'fetch' })],
    [
      'an adapter function',
      (c) => c.get(victim(), { adapter: (config) => axios.getAdapter('fetch')(config) }),
    ],
    ['transport', (c) => c.get(victim(), { transport: { request: httpRequest } })],
    ['socketPath', (c) => c.get('http://localhost/', { socketPath: join(socketDir, 's.sock') })],
    [
      'proxy: an allowed host',
      (c) => c.get(victim(), { proxy: { protocol: 'http', host: 'models.internal', port: lab.port } }),
    ],
    [
      'a beforeRedirect hook replacing the agents',
      (c) =>
        c.get(redirect(), {
          beforeRedirect: (o: Record<string, { http?: unknown }>) => {
            if (o.agents) o.agents.http = new HttpAgent();
          },
        }),
    ],
    [
      'a beforeRedirect hook setting socketPath',
      (c) =>
        c.get(redirect(), {
          beforeRedirect: (o: Record<string, unknown>) => {
            o.socketPath = join(socketDir, 's.sock');
          },
        }),
    ],
    [
      'a beforeRedirect hook replacing nativeProtocols (a module that ignores the agent)',
      (c) =>
        c.get(redirect(), {
          beforeRedirect: (o: Record<string, unknown>) => {
            o.nativeProtocols = {
              'http:': {
                request: (native: object, cb: () => void) =>
                  httpRequest({ ...native, agent: new HttpAgent() }, cb),
              },
            };
          },
        }),
    ],
    [
      'httpVersion: an object whose valueOf answers 1 to the check and 2 to axios',
      (c) => {
        let reads = 0;
        return c.get(victim(), { httpVersion: { valueOf: () => (reads++ === 0 ? 1 : 2) } as never });
      },
    ],
    [
      'a transformRequest setting this.httpAgent',
      (c) =>
        c.get(victim(), {
          transformRequest: [
            function (this: InternalAxiosRequestConfig, data: unknown) {
              this.httpAgent = new HttpAgent();
              return data;
            },
          ],
        }),
    ],
    [
      "a transformRequest setting this.adapter = 'fetch'",
      (c) =>
        c.get(victim(), {
          transformRequest: [
            function (this: InternalAxiosRequestConfig, data: unknown) {
              this.adapter = 'fetch';
              return data;
            },
          ],
        }),
    ],
  ])('%s: refused before connecting', async (name, run) => {
    const result = await attempt(() => run(guardedClient(options)));
    // A redirect case makes its first hop to the allowed origin (s4); nothing may reach anything else.
    const firstHop = name.includes('beforeRedirect') ? 1 : 0;
    expect({ result, reached: reached() }).toEqual({ result: CLIENT_OPTION, reached: firstHop });
    expect(lab.counts.s4).toBe(firstHop);
  });

  it('proxy: null makes axios read HTTP_PROXY: refused', async () => {
    const saved = process.env.HTTP_PROXY;
    process.env.HTTP_PROXY = `http://models.internal:${lab.port}`;
    try {
      const result = await attempt(() => guardedClient(options).get(victim(), { proxy: null as never }));
      expect({ result, reached: reached() }).toEqual({ result: CLIENT_OPTION, reached: 0 });
    } finally {
      if (saved === undefined) delete process.env.HTTP_PROXY;
      else process.env.HTTP_PROXY = saved;
    }
  });

  it('an interceptor added later, a replaced default, and a create() child are checked too', async () => {
    const intercepted = guardedClient(options);
    intercepted.interceptors.request.use((config) => Object.assign(config, { httpAgent: new HttpAgent() }));
    const replaced = guardedClient(options);
    replaced.defaults.httpAgent = new HttpAgent();
    const results = {
      interceptor: await attempt(() => intercepted.get(victim())),
      defaults: await attempt(() => replaced.get(victim())),
      child: await attempt(() => guardedClient(options).create({}).get(victim(), { httpVersion: 2 })),
    };
    expect({ results, reached: reached() }).toEqual({
      results: { interceptor: CLIENT_OPTION, defaults: CLIENT_OPTION, child: CLIENT_OPTION },
      reached: 0,
    });
  });

  it('clearing, ejecting or replacing the interceptors, or their order, does not remove the check', async () => {
    const cleared = guardedClient(options);
    cleared.interceptors.request.clear();
    const ejected = guardedClient(options);
    ejected.interceptors.request.eject(0);
    const emptied = guardedClient(options);
    (emptied.interceptors.request as { handlers?: unknown[] }).handlers = [];
    const childCleared = guardedClient(options).create({});
    childCleared.interceptors.request.clear();
    const replaced = guardedClient(options);
    const Manager = replaced.interceptors.request.constructor as new () => unknown;
    const replacing = () => {
      (replaced.interceptors as { request: unknown }).request = new Manager();
    };
    // axios runs request interceptors in the order they were added with this transitional flag: a later
    // interceptor runs after the guard's and can replace the transform list the guard appended to.
    const reordered = guardedClient(options);
    reordered.interceptors.request.use((config) =>
      Object.assign(config, { transformRequest: [(data: unknown) => data], adapter: 'fetch' }),
    );
    const results = {
      cleared: await attempt(() => cleared.get(victim(), { httpAgent: new HttpAgent() })),
      ejected: await attempt(() => ejected.get(victim(), { httpVersion: 2 })),
      emptied: await attempt(() => emptied.get(victim(), { adapter: 'fetch' })),
      childCleared: await attempt(() => childCleared.get(victim(), { httpVersion: 2 })),
      replacing: (() => {
        try {
          replacing();
          return 'replaced';
        } catch (error) {
          return (error as Error).constructor.name;
        }
      })(),
      replaced: await attempt(() => replaced.get(victim(), { httpVersion: 2 })),
      reordered: await attempt(() =>
        reordered.get(victim(), { transitional: { legacyInterceptorReqResOrdering: false } as never }),
      ),
      // The default (legacy) order runs the interceptors added later first: the same interceptor.
      legacyOrder: await attempt(() => reordered.get(victim())),
    };
    expect({ results, reached: reached() }).toEqual({
      results: {
        cleared: CLIENT_OPTION,
        ejected: CLIENT_OPTION,
        emptied: CLIENT_OPTION,
        childCleared: CLIENT_OPTION,
        replacing: 'TypeError',
        replaced: CLIENT_OPTION,
        reordered: CLIENT_OPTION,
        legacyOrder: CLIENT_OPTION,
      },
      reached: 0,
    });
  });

  it('options the agent overrides are not refused: lookup, family; redirects are checked hop by hop', async () => {
    const lookup = (_h: string, _o: object, cb: (e: null, a: string, f: number) => void) =>
      cb(null, '127.0.0.1', 4);
    const results = {
      // Only the caller's lookup knows this name; the guarded agent resolves with its own and fails.
      lookup: await attempt(() =>
        guardedClient(options).get(`http://only-mine.test:${lab.portB}/`, { lookup } as never),
      ),
      family: await attempt(() =>
        guardedClient(options).get(`http://localhost:${lab.portB}/`, { family: 4 }),
      ),
      redirect: await attempt(() => guardedClient(options).get(redirect(), { maxRedirects: 20 })),
      noRedirects: await attempt(() => guardedClient(options).get(victim(), { maxRedirects: 0 })),
    };
    expect({ results, victim: lab.counts.s4b }).toEqual({
      results: {
        lookup: 'other: ENOTFOUND',
        family: NET_GUARD_ERROR_CODE.blockedDestination,
        redirect: NET_GUARD_ERROR_CODE.blockedDestination,
        noRedirects: NET_GUARD_ERROR_CODE.blockedDestination,
      },
      victim: 0,
    });
  });

  it('allowed requests still work: plain, a later interceptor, a create() child, a body with transformRequest', async () => {
    const allowed = `http://models.internal:${lab.port}/`;
    const withInterceptor = guardedClient(options);
    withInterceptor.interceptors.request.use((config) => {
      config.headers.set('x-probe', '1');
      return config;
    });
    const results = {
      plain: await attempt(() => guardedClient(options).get(allowed)),
      interceptor: await attempt(() => withInterceptor.get(allowed)),
      child: await attempt(() => guardedClient(options).create({ baseURL: allowed }).get('/')),
      body: await attempt(() =>
        guardedClient(options).post(
          allowed,
          { a: 1 },
          { transformRequest: [(data: unknown) => JSON.stringify(data)] },
        ),
      ),
    };
    expect({ results, s4: lab.counts.s4, probe: lab.seen[1]?.headers['x-probe'] }).toEqual({
      results: {
        plain: 'answered 200',
        interceptor: 'answered 200',
        child: 'answered 200',
        body: 'answered 200',
      },
      s4: 4,
      probe: '1',
    });
  });
});

describe('createGuardedAxios: settings', () => {
  it('fixed keys in the instance settings or in create() are an exception', () => {
    expect(() => createGuardedAxios(axios, {}, { httpAgent: new HttpAgent() })).toThrow(
      /createGuardedAxios: httpAgent is set by the guard/,
    );
    expect(() => createGuardedAxios(axios, {}, { proxy: { host: 'proxy.example', port: 3128 } })).toThrow(
      /proxy/,
    );
    expect(() => createGuardedAxios(axios).create({ adapter: 'fetch' })).toThrow(
      /adapter is set by the guard/,
    );
  });

  it('defaults: the ceilings, the policy reaches both agents (one guard), the caller settings are kept', async () => {
    const client = createGuardedAxios(
      axios,
      { extraBlockedSubnets: ['93.184.216.0/24'], maxRedirects: 2, timeoutMs: 5 },
      { baseURL: 'https://api.example.com' },
    );
    const { defaults } = client;
    const refused = (agent: unknown, host: string) =>
      new Promise<boolean>((done) => {
        (
          agent as { createConnection: (o: object, cb: (e: Error | null) => void) => unknown }
        ).createConnection({ host, port: 80 }, (error) => done(error instanceof BlockedDestinationError));
      });
    expect({
      proxy: defaults.proxy,
      httpVersion: (defaults as { httpVersion?: unknown }).httpVersion,
      adapter: defaults.adapter,
      maxRedirects: defaults.maxRedirects,
      maxContentLength: defaults.maxContentLength,
      timeout: defaults.timeout,
      baseURL: defaults.baseURL,
      http: await refused(defaults.httpAgent, '93.184.216.34'),
      https: await refused(defaults.httpsAgent, '10.0.0.1'),
      sameLookup:
        (defaults.httpAgent as { options: { lookup: unknown } }).options.lookup ===
        (defaults.httpsAgent as { options: { lookup: unknown } }).options.lookup,
    }).toEqual({
      proxy: false,
      httpVersion: 1,
      adapter: 'http',
      maxRedirects: 2,
      maxContentLength: NET_GUARD_DEFAULTS.maxResponseBytes,
      timeout: 5,
      baseURL: 'https://api.example.com',
      http: true,
      https: true,
      sameLookup: true,
    });
  });
});
