import { get as httpGet, request as httpRequest } from 'node:http';
import { get as httpsGet } from 'node:https';

import axios from 'axios';
import * as undici from 'undici';

import { BlockedDestinationError } from './blocked-destination.error';
import type { ConnectionGuardOptions } from './connection-guard-options';
import { createAllowRules } from './create-allow-rules';
import { createGuardedAgents } from './guarded-agent';
import { createGuardedAxios } from './guarded-axios';
import { createGuardedConnect } from './guarded-connect';
import { createGuardedDispatcher } from './guarded-dispatcher';
import { netGuardStats } from './net-guard-stats';
import { createSafeFetch } from './safe-fetch';
import { startAllowLab } from './testing/allow-lab';
import { TLS_FIXTURE } from './testing/tls-fixture';
import type { AllowRule } from './types/allow-rule.type';
import type { AllowedEvent } from './types/allowed-event.type';

/**
 * Allow rules against real loopback servers through every HTTP/1 client. A rule is a pair: the
 * requested origin AND the addresses it may resolve to. Every refusal is asserted by its stage, its
 * `rule` field and ZERO connections at the server that an unchecked connection would reach;
 * every admission by status 200, one connection and one `onAllowedByRule` event.
 */
type Lab = Awaited<ReturnType<typeof startAllowLab>>;
type Client = { get(url: string): Promise<string>; close(): Promise<void> };

/** A request outcome in one line: `200 s4`, or `blocked <stage> <rule or ->`, or `error <code>`. */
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

const viaNodeAgents =
  (make: (options: ConnectionGuardOptions) => { http: unknown; https: unknown }) =>
  (options: ConnectionGuardOptions): Client => {
    const agents = make(options) as { http: import('node:http').Agent; https: import('node:https').Agent };
    return {
      get: (url) =>
        new Promise((done) => {
          const tls = url.startsWith('https:');
          const request = (tls ? httpsGet : httpGet)(
            url,
            { agent: tls ? agents.https : agents.http, ca: TLS_FIXTURE.cert },
            (response) => {
              let body = '';
              response.on('data', (chunk) => {
                body += chunk;
              });
              response.on('end', () => done(`${response.statusCode} ${body}`));
            },
          );
          request.on('error', (error) => done(outcome(error)));
        }),
      close: async () => {
        agents.http.destroy();
        agents.https.destroy();
      },
    };
  };

const viaUndici =
  (make: (options: ConnectionGuardOptions) => undici.Dispatcher) =>
  (options: ConnectionGuardOptions): Client => {
    const dispatcher = make(options);
    return {
      get: async (url) => {
        try {
          const response = await undici.fetch(url, { dispatcher, redirect: 'manual' });
          return `${response.status} ${await response.text()}`;
        } catch (error) {
          return outcome(error);
        }
      },
      close: () => dispatcher.close(),
    };
  };

const viaSafeFetch = (options: ConnectionGuardOptions): Client => {
  const dispatcher = createGuardedDispatcher(undici, { ...options, connect: { ca: TLS_FIXTURE.cert } });
  const safeFetch = createSafeFetch({
    dispatcher,
    fetch: undici.fetch,
    ...(options.allowedPorts === undefined ? {} : { allowedPorts: options.allowedPorts }),
  });
  return {
    get: async (url) => {
      try {
        const response = await safeFetch(url);
        return `${response.status} ${await response.text()}`;
      } catch (error) {
        return outcome(error);
      }
    },
    close: () => dispatcher.close(),
  };
};

const CLIENTS: ReadonlyArray<readonly [string, (options: ConnectionGuardOptions) => Client]> = [
  ['http(s) agents', viaNodeAgents((options) => createGuardedAgents(options))],
  [
    'axios',
    (options) => {
      const client = createGuardedAxios(axios, { ...options, ca: TLS_FIXTURE.cert });
      return {
        get: async (url) => {
          try {
            const response = await client.get(url, {
              responseType: 'text',
              maxRedirects: 0,
              validateStatus: () => true,
            });
            return `${response.status} ${response.data}`;
          } catch (error) {
            return outcome(error);
          }
        },
        close: async () => undefined,
      };
    },
  ],
  [
    'undici connector',
    viaUndici(
      (options) =>
        new undici.Agent({
          connect: createGuardedConnect(undici.buildConnector, {
            ...options,
            connect: { ca: TLS_FIXTURE.cert },
          }),
        }),
    ),
  ],
  [
    'undici dispatcher',
    viaUndici((options) =>
      createGuardedDispatcher(undici, { ...options, connect: { ca: TLS_FIXTURE.cert } }),
    ),
  ],
  ['safe fetch', viaSafeFetch],
];

describe.each(CLIENTS)('allow rules through %s', (_name, create) => {
  let lab: Lab;
  let events: AllowedEvent[] = [];
  let client: Client | undefined;

  beforeAll(async () => {
    lab = await startAllowLab();
  });
  afterAll(async () => {
    await lab.close();
  });
  beforeEach(() => {
    lab.reset();
    events = [];
  });
  afterEach(async () => {
    await client?.close();
    client = undefined;
  });

  /** A client with the lab resolver, the rules (if any) and the event recorder. */
  const open = (rules?: AllowRule[], extra: ConnectionGuardOptions = {}): Client => {
    client = create({
      resolve: lab.resolve,
      ...(rules === undefined ? {} : { allow: createAllowRules(rules) }),
      onAllowedByRule: (event) => events.push(event),
      ...extra,
    });
    return client;
  };
  const models = (): AllowRule => ({
    origin: `http://models.internal:${lab.port}`,
    addresses: ['127.0.0.1'],
    label: 'models',
  });
  const labels = () => events.map((event) => event.rule);

  it('#1 control: without rules the internal name is refused by its zone, nothing connects', async () => {
    await expect(open().get(`http://models.internal:${lab.port}/`)).resolves.toBe('blocked host -');
    expect(lab.counts).toEqual({ s4: 0, s6: 0, s4b: 0, tls: 0 });
  });

  it('#2 createAllowRules([]) admits nothing: empty is not "allow all"', async () => {
    await expect(open([]).get(`http://models.internal:${lab.port}/`)).resolves.toBe('blocked host -');
    expect(lab.counts.s4).toBe(0);
  });

  it('#3 a rule admits its origin: 200, one connection, one event, the per-label counter', async () => {
    const before = netGuardStats().allowed.models ?? 0;
    await expect(open([models()]).get(`http://models.internal:${lab.port}/`)).resolves.toBe('200 s4');
    expect({ s4: lab.counts.s4, events }).toEqual({
      s4: 1,
      events: [
        {
          rule: 'models',
          scheme: 'http:',
          target: 'models.internal',
          port: lab.port,
          address: '127.0.0.1',
          via: _name === 'http(s) agents' || _name === 'axios' ? 'agent' : 'undici',
        },
      ],
    });
    expect((netGuardStats().allowed.models ?? 0) - before).toBe(1);
  });

  it('#4 the request host is canonicalized like the rule: case, a trailing dot, full-width letters', async () => {
    const opened = open([models()]);
    await expect(opened.get(`http://MODELS.internal.:${lab.port}/`)).resolves.toBe('200 s4');
    await expect(opened.get(`http://ｍodels.internal:${lab.port}/`)).resolves.toBe('200 s4');
    expect({ s4: lab.counts.s4, labels: labels() }).toEqual({ s4: 2, labels: ['models', 'models'] });
  });

  it('#5 another name pointed at the allowed address is not admitted by the rule', async () => {
    await expect(open([models()]).get(`http://evil.test:${lab.port}/`)).resolves.toBe('blocked port -');
    await expect(
      open([models()], { allowedPorts: 'any' }).get(`http://evil.test:${lab.port}/`),
    ).resolves.toBe('blocked address -');
    expect({ s4: lab.counts.s4, events }).toEqual({ s4: 0, events: [] });
  });

  it('#6 the allowed name re-pointed to another address is refused rule-address on the next connection', async () => {
    const before = netGuardStats().blocked['rule-address'] ?? 0;
    const opened = open([
      { origin: `http://flip.internal:${lab.port}`, addresses: ['127.0.0.1'], label: 'flip' },
    ]);
    await expect(opened.get(`http://flip.internal:${lab.port}/`)).resolves.toBe('200 s4');
    lab.answer('flip.internal', '::1');
    await expect(opened.get(`http://flip.internal:${lab.port}/`)).resolves.toBe('blocked rule-address flip');
    expect({ s4: lab.counts.s4, s6: lab.counts.s6 }).toEqual({ s4: 1, s6: 0 });
    expect((netGuardStats().blocked['rule-address'] ?? 0) - before).toBe(1);
  });

  it('#7 EVERY address of the answer must be allowed, not some', async () => {
    const opened = open([
      { origin: `http://mixed.internal:${lab.port}`, addresses: ['127.0.0.1'], label: 'mixed' },
    ]);
    await expect(opened.get(`http://mixed.internal:${lab.port}/`)).resolves.toBe(
      'blocked rule-address mixed',
    );
    expect(lab.counts).toEqual({ s4: 0, s6: 0, s4b: 0, tls: 0 });
  });

  it('#8 an answer inside all of the addresses is admitted', async () => {
    const opened = open([
      { origin: `http://mixed.internal:${lab.port}`, addresses: ['127.0.0.1', '::1'], label: 'mixed' },
    ]);
    await expect(opened.get(`http://mixed.internal:${lab.port}/`)).resolves.toMatch(/^200 s[46]$/);
    expect(lab.counts.s4 + lab.counts.s6).toBe(1);
  });

  it('#9 an IPv4-mapped answer is matched by its IPv4, and cannot carry another one', async () => {
    const mapped = (addresses: string[]) =>
      open([{ origin: `http://mapped.internal:${lab.port}`, addresses, label: 'mapped' }]).get(
        `http://mapped.internal:${lab.port}/`,
      );
    await expect(mapped(['127.0.0.1'])).resolves.toBe('200 s4');
    await client?.close();
    await expect(mapped(['10.0.0.1/32'])).resolves.toBe('blocked rule-address mapped');
    expect(lab.counts.s4).toBe(1);
  });

  it('#10 the same host on another port is not admitted: a near miss names the rule', async () => {
    const result = await open([models()]).get(`http://models.internal:${lab.portB}/`);
    expect({ result, s4b: lab.counts.s4b }).toEqual({ result: 'blocked host models', s4b: 0 });
  });

  it('#10b a rule without a port (the scheme default) does not admit the same host on another port', async () => {
    const result = await open([
      { origin: 'http://models.internal', addresses: ['127.0.0.1'], label: 'models-80' },
    ]).get(`http://models.internal:${lab.port}/`);
    expect({ result, s4: lab.counts.s4, events }).toEqual({
      result: 'blocked host models-80',
      s4: 0,
      events: [],
    });
  });

  it('#11 the same host and port with another scheme is not admitted: a near miss names the rule', async () => {
    const result = await open([models()]).get(`https://models.internal:${lab.port}/`);
    expect({ result, s4: lab.counts.s4, s6: lab.counts.s6 }).toEqual({
      result: 'blocked host models',
      s4: 0,
      s6: 0,
    });
  });

  it('#11b an https rule admits TLS to its origin (certificate checked for the rule name)', async () => {
    const opened = open([
      { origin: `https://models.internal:${lab.tlsPort}`, addresses: ['127.0.0.1'], label: 'tls' },
    ]);
    await expect(opened.get(`https://models.internal:${lab.tlsPort}/`)).resolves.toBe('200 tls');
    expect({ tls: lab.counts.tls, events: events.map((e) => [e.rule, e.scheme]) }).toEqual({
      tls: 1,
      events: [['tls', 'https:']],
    });
  });

  it('#13 a literal rule admits the address in every spelling WHATWG URL reads as it', async () => {
    const opened = open([{ origin: `http://127.0.0.1:${lab.port}`, label: 'literal' }]);
    for (const host of ['127.0.0.1', '0x7f.1', '2130706433']) {
      await expect(opened.get(`http://${host}:${lab.port}/`)).resolves.toBe('200 s4');
    }
    expect({ s4: lab.counts.s4, labels: labels() }).toEqual({
      s4: 3,
      labels: ['literal', 'literal', 'literal'],
    });
  });

  it('#14 a literal rule does not admit the mapped form or a name of the same address', async () => {
    const opened = open([{ origin: `http://127.0.0.1:${lab.port}`, label: 'literal' }]);
    await expect(opened.get(`http://[::ffff:127.0.0.1]:${lab.port}/`)).resolves.toBe('blocked host -');
    await expect(opened.get(`http://localhost:${lab.port}/`)).resolves.toBe('blocked host -');
    expect({ s4: lab.counts.s4, s6: lab.counts.s6, events }).toEqual({ s4: 0, s6: 0, events: [] });
  });

  it('#15 an IPv6 literal rule admits its canonical and non-canonical spellings', async () => {
    const opened = open([{ origin: `http://[::1]:${lab.port}`, label: 'v6' }]);
    await expect(opened.get(`http://[::1]:${lab.port}/`)).resolves.toBe('200 s6');
    await expect(opened.get(`http://[0:0::1]:${lab.port}/`)).resolves.toBe('200 s6');
    expect({ s4: lab.counts.s4, s6: lab.counts.s6 }).toEqual({ s4: 0, s6: 2 });
  });

  it('#25 two rules for one host on different ports keep their own address pins', async () => {
    const opened = open([
      { origin: `http://multi.internal:${lab.port}`, addresses: ['127.0.0.1'], label: 'multi-a' },
      { origin: `http://multi.internal:${lab.portB}`, addresses: ['127.0.0.2'], label: 'multi-b' },
    ]);
    await expect(opened.get(`http://multi.internal:${lab.port}/`)).resolves.toBe('200 s4');
    await expect(opened.get(`http://multi.internal:${lab.portB}/`)).resolves.toBe(
      'blocked rule-address multi-b',
    );
    expect({ s4: lab.counts.s4, s4b: lab.counts.s4b, labels: labels() }).toEqual({
      s4: 1,
      s4b: 0,
      labels: ['multi-a'],
    });
  });

  it('#26 a throwing onAllowedByRule does not change the decision and becomes a warning', async () => {
    const warn = jest.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    const opened = open([models()], {
      onAllowedByRule: () => {
        throw new Error('typo in the audit hook');
      },
    });
    await expect(opened.get(`http://models.internal:${lab.port}/`)).resolves.toBe('200 s4');
    expect({
      s4: lab.counts.s4,
      warnings: warn.mock.calls
        .map(([, options]) => (options as { code?: string } | undefined)?.code)
        .filter((code) => code?.startsWith('NET_GUARD')),
    }).toEqual({ s4: 1, warnings: ['NET_GUARD_ON_ALLOWED_FAILED'] });
  });

  it('traffic no rule names is decided as without rules: the rule port does not open other hosts', async () => {
    const opened = open([models()]);
    await expect(opened.get(`http://127.0.0.1:${lab.port}/`)).resolves.toBe('blocked host -');
    await expect(opened.get(`http://pub.test:${lab.port}/`)).resolves.toBe('blocked port -');
    expect(lab.counts).toEqual({ s4: 0, s6: 0, s4b: 0, tls: 0 });
  });
});

describe('allow rules through the http agent: forms only a raw request can carry', () => {
  let lab: Lab;
  beforeAll(async () => {
    lab = await startAllowLab();
  });
  afterAll(async () => {
    await lab.close();
  });
  beforeEach(() => lab.reset());

  const raw = (agent: import('node:http').Agent, host: string, port: number, auth?: string) =>
    new Promise<string>((done) => {
      const request = httpRequest({ host, port, agent, path: '/', ...(auth ? { auth } : {}) }, (response) => {
        response.resume();
        response.on('end', () => done(`${response.statusCode}`));
      });
      request.on('error', (error) => done(outcome(error)));
      request.end();
    });

  it('#15 a zone on the allowed IPv6 literal is refused, never matched', async () => {
    const agents = createGuardedAgents({
      allow: createAllowRules([{ origin: `http://[::1]:${lab.port}`, label: 'v6' }]),
    });
    await expect(raw(agents.http, '::1%lo0', lab.port)).resolves.toBe('blocked host -');
    expect(lab.counts.s6).toBe(0);
    agents.http.destroy();
  });

  it('#16/#17 userinfo is not part of the origin: the host decides', async () => {
    const allow = createAllowRules([
      { origin: `http://models.internal:${lab.port}`, addresses: ['127.0.0.1'], label: 'models' },
    ]);
    const agents = createGuardedAgents({ allow, resolve: lab.resolve });
    await expect(raw(agents.http, 'models.internal', lab.port, 'evil.test:x')).resolves.toBe('200');
    await expect(raw(agents.http, 'evil.test', 80, `models.internal:${lab.port}`)).resolves.toBe(
      'blocked address -',
    );
    expect({
      match16: allow.match(`http://evil.test@models.internal:${lab.port}/`),
      match17: allow.match(`http://models.internal:${lab.port}@evil.test/`),
      s4: lab.counts.s4,
    }).toEqual({ match16: 'models', match17: null, s4: 1 });
    agents.http.destroy();
  });

  it.each([
    ['0.0.0.0', '127.0.0.1 (s4)'],
    ['::', '::1 (s6)'],
  ])(
    'a literal rule on %s (a bind address) is refused at construction: the OS connects it to %s',
    async (address) => {
      const origin = address.includes(':')
        ? `http://[${address}]:${lab.port}`
        : `http://${address}:${lab.port}`;
      let refusal: string | null = null;
      let allow: ReturnType<typeof createAllowRules> | undefined;
      try {
        allow = createAllowRules([{ origin, label: 'bind' }]);
      } catch (error) {
        refusal = (error as Error).message;
      }
      // Whatever construction did, the client must not reach a loopback server through this host.
      const agents = createGuardedAgents(allow === undefined ? {} : { allow });
      const result = await raw(agents.http, address, lab.port);
      agents.http.destroy();
      expect({ refusal, result, counts: lab.counts }).toEqual({
        refusal: expect.stringContaining('which is not a destination'),
        result: 'blocked host -',
        counts: { s4: 0, s6: 0, s4b: 0, tls: 0 },
      });
    },
  );

  it('a rule on a host of dots only is refused at construction; the host is refused before DNS', async () => {
    const asked: string[] = [];
    let refusal: string | null = null;
    let allow: ReturnType<typeof createAllowRules> | undefined;
    try {
      allow = createAllowRules([{ origin: `http://.:${lab.port}`, addresses: ['127.0.0.1'], label: 'dots' }]);
    } catch (error) {
      refusal = (error as Error).message;
    }
    // A resolver that would answer the empty name with the loopback server, were it ever asked.
    const agents = createGuardedAgents({
      ...(allow === undefined ? {} : { allow }),
      allowedPorts: 'any',
      resolve: (hostname, _options, callback) => {
        asked.push(hostname);
        setImmediate(() => callback(null, [{ address: '127.0.0.1', family: 4 }]));
      },
    });
    const results = [await raw(agents.http, '.', lab.port), await raw(agents.http, '..', lab.port)];
    agents.http.destroy();
    expect({ refusal, results, asked, s4: lab.counts.s4 }).toEqual({
      refusal: expect.stringContaining('the host does not parse'),
      results: ['blocked host -', 'blocked host -'],
      asked: [],
      s4: 0,
    });
  });
});
