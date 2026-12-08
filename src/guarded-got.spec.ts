import { type ClientRequest, Agent as HttpAgent, type IncomingMessage } from 'node:http';

import { NET_GUARD_DEFAULTS } from './constants/net-guard-defaults.constant';
import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { createAllowRules } from './create-allow-rules';
import { createGuardedGot } from './guarded-got';
import { startAllowLab } from './testing/allow-lab';

/**
 * got is ESM-only and this suite runs as CommonJS, so real got (16.2.0 and 13.0.0) is exercised by the
 * consumer matrix (`scripts/consumer-matrix.sh clients` runs `scripts/client-options-probe.mjs`: every
 * per-request option against loopback servers). Here: what `createGuardedGot` hands to `got.extend`, the
 * `request` function got calls with the native options after every hook, and the hook that keeps the check
 * last, against the same loopback lab.
 */
type Lab = Awaited<ReturnType<typeof startAllowLab>>;
type Native = Record<string, unknown>;
type Guarded = {
  agent: { http: HttpAgent; https: unknown };
  http2: boolean;
  request: (url: URL, options: Native, callback?: (response: IncomingMessage) => void) => ClientRequest;
  maxRedirects: number;
  timeout: { request: number };
  hooks: { beforeRequest: Array<(options: Native) => void> };
};

let lab: Lab;
beforeAll(async () => {
  lab = await startAllowLab();
});
afterAll(() => lab.close());
beforeEach(() => lab.reset());

/** A got stand-in: `extend` records its arguments; the last one is the guard's settings. */
const capture = (defaults?: object): { guarded: Guarded; extended: object[] } => {
  const extended: object[] = [];
  createGuardedGot(
    { extend: (...options: object[]) => extended.push(...options) },
    {
      allow: createAllowRules([{ origin: `http://models.internal:${lab.port}`, addresses: ['127.0.0.1'] }]),
      resolve: lab.resolve,
      allowedPorts: 'any',
    },
    defaults,
  );
  return { guarded: extended.at(-1) as Guarded, extended };
};

const send = (guarded: Guarded, url: string, native: Native): Promise<string> =>
  new Promise((done) => {
    try {
      const request = guarded.request(new URL(url), native, (response) => {
        response.resume();
        response.on('end', () => done(`answered ${response.statusCode}`));
      });
      request.on('error', (error: NodeJS.ErrnoException) => done(error.code ?? error.message));
      request.end();
    } catch (error) {
      done((error as NodeJS.ErrnoException).code ?? String(error));
    }
  });

describe('createGuardedGot: the request function got calls after every hook', () => {
  it('connects through the guarded agent of the protocol: the allowed origin answers, a loopback literal is refused', async () => {
    const { guarded } = capture();
    const results = {
      allowed: await send(guarded, `http://models.internal:${lab.port}/`, { agent: guarded.agent.http }),
      victim: await send(guarded, `http://127.0.0.1:${lab.portB}/`, { agent: guarded.agent.http }),
    };
    expect({ results, s4: lab.counts.s4, s4b: lab.counts.s4b }).toEqual({
      results: { allowed: 'answered 200', victim: NET_GUARD_ERROR_CODE.blockedDestination },
      s4: 1,
      s4b: 0,
    });
  });

  // Every row has three entries: jest takes a test function with more parameters than the row for a `done` callback.
  it.each<[string, (guarded: Guarded) => Native, string]>([
    ['another agent', () => ({ agent: new HttpAgent() }), 'allowed'],
    ['no agent (Node global agent)', () => ({ agent: undefined }), 'allowed'],
    ['agent: false', () => ({ agent: false }), 'allowed'],
    ['the https agent on an http URL', (g) => ({ agent: g.agent.https }), 'allowed'],
    ['createConnection', (g) => ({ agent: g.agent.http, createConnection: () => undefined }), 'allowed'],
    [
      'socketPath (enableUnixSockets)',
      (g) => ({ agent: g.agent.http, socketPath: '/tmp/x.sock' }),
      'allowed',
    ],
    ['h2session', (g) => ({ agent: g.agent.http, h2session: {} }), 'allowed'],
    ['a scheme other than http/https', (g) => ({ agent: g.agent.http }), 'ftp://models.internal/'],
  ])('%s: refused before connecting', async (_name, native, url) => {
    const { guarded } = capture();
    const result = await send(
      guarded,
      url === 'allowed' ? `http://models.internal:${lab.port}/` : url,
      native(guarded),
    );
    expect({ result, s4: lab.counts.s4 }).toEqual({ result: NET_GUARD_ERROR_CODE.clientOption, s4: 0 });
  });
});

describe('createGuardedGot: the request function in the (options, callback) form', () => {
  // got's cache path (the `cache` option: cacheable-request) calls request(options, callback), the
  // target in the options, as http.request takes it.
  const sendOptions = (guarded: Guarded, native: Native): Promise<string> =>
    new Promise((done) => {
      try {
        const request = (
          guarded.request as unknown as (o: Native, cb: (r: IncomingMessage) => void) => ClientRequest
        )(native, (response) => {
          response.resume();
          response.on('end', () => done(`answered ${response.statusCode}`));
        });
        request.on('error', (error: NodeJS.ErrnoException) => done(error.code ?? error.message));
        request.end();
      } catch (error) {
        done((error as NodeJS.ErrnoException).code ?? String(error));
      }
    });

  it('the allowed origin answers; a loopback target, another agent, no protocol and another scheme are refused', async () => {
    const { guarded } = capture();
    const target = (host: string, port: number) => ({ protocol: 'http:', hostname: host, port, path: '/' });
    const results = {
      allowed: await sendOptions(guarded, {
        ...target('models.internal', lab.port),
        agent: guarded.agent.http,
      }),
      victim: await sendOptions(guarded, { ...target('127.0.0.1', lab.portB), agent: guarded.agent.http }),
      otherAgent: await sendOptions(guarded, {
        ...target('models.internal', lab.port),
        agent: new HttpAgent(),
      }),
      noProtocol: await sendOptions(guarded, {
        ...target('models.internal', lab.port),
        protocol: undefined,
        agent: guarded.agent.http,
      }),
      otherScheme: await sendOptions(guarded, {
        ...target('models.internal', lab.port),
        protocol: 'ftp:',
        agent: guarded.agent.http,
      }),
    };
    expect({ results, s4: lab.counts.s4, s4b: lab.counts.s4b }).toEqual({
      results: {
        allowed: 'answered 200',
        victim: NET_GUARD_ERROR_CODE.blockedDestination,
        otherAgent: NET_GUARD_ERROR_CODE.clientOption,
        noProtocol: NET_GUARD_ERROR_CODE.clientOption,
        otherScheme: NET_GUARD_ERROR_CODE.clientOption,
      },
      s4: 1,
      s4b: 0,
    });
  });
});

describe('createGuardedGot: a hook that replaces request is refused', () => {
  /** got's loop: it iterates the list it holds, so a hook pushed during the round runs in it. */
  const runHooks = (options: Native & { hooks: { beforeRequest: Array<(o: Native) => void> } }): string => {
    try {
      for (const hook of options.hooks.beforeRequest) {
        hook(options);
      }
      return 'passed';
    } catch (error) {
      return (error as NodeJS.ErrnoException).code ?? String(error);
    }
  };

  it('the check runs after a later hook, also on a second round (redirect, retry), without piling up', () => {
    const { guarded } = capture();
    const swap = (options: Native) => {
      options.request = () => undefined;
    };
    const replacing = {
      request: guarded.request,
      hooks: { beforeRequest: [...guarded.hooks.beforeRequest, swap] },
    };
    const harmless = {
      request: guarded.request,
      hooks: { beforeRequest: [...guarded.hooks.beforeRequest, () => {}] },
    };
    const rounds = [runHooks(harmless), runHooks(harmless)];
    expect({
      replacing: runHooks(replacing),
      perRequestOption: runHooks({
        request: () => undefined,
        hooks: { beforeRequest: [...guarded.hooks.beforeRequest] },
      }),
      rounds,
      hooksAfterTwoRounds: harmless.hooks.beforeRequest.length,
    }).toEqual({
      replacing: NET_GUARD_ERROR_CODE.clientOption,
      perRequestOption: NET_GUARD_ERROR_CODE.clientOption,
      rounds: ['passed', 'passed'],
      hooksAfterTwoRounds: 3,
    });
  });
});

describe('createGuardedGot: settings', () => {
  it('the caller defaults go first, the guard settings last; ceilings and http2: false', () => {
    const { guarded, extended } = capture({ prefixUrl: 'https://api.example.com' });
    expect({
      first: extended[0],
      count: extended.length,
      http2: guarded.http2,
      maxRedirects: guarded.maxRedirects,
      timeout: guarded.timeout,
      sameGuard:
        (guarded.agent.http as unknown as { options: { lookup: unknown } }).options.lookup ===
        (guarded.agent.https as { options: { lookup: unknown } }).options.lookup,
    }).toEqual({
      first: { prefixUrl: 'https://api.example.com' },
      count: 2,
      http2: false,
      maxRedirects: NET_GUARD_DEFAULTS.maxRedirects,
      timeout: { request: NET_GUARD_DEFAULTS.fetchTimeoutMs },
      sameGuard: true,
    });
  });

  it.each(['agent', 'request', 'http2', 'h2session', 'createConnection'])(
    '%s in the defaults is an exception',
    (key) => {
      expect(() => createGuardedGot({ extend: () => undefined }, {}, { [key]: true })).toThrow(
        new RegExp(`createGuardedGot: ${key} is set by the guard`),
      );
    },
  );
});
