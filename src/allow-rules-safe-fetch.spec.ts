import * as undici from 'undici';

import { BlockedDestinationError } from './blocked-destination.error';
import { createAllowRules } from './create-allow-rules';
import { createGuardedConnect } from './guarded-connect';
import { createGuardedDispatcher } from './guarded-dispatcher';
import { createSafeFetch } from './safe-fetch';
import { startAllowLab } from './testing/allow-lab';
import type { AllowRule } from './types/allow-rule.type';
import type { AllowRules } from './types/allow-rules.type';
import type { SafeFetchOptions } from './types/safe-fetch-options.type';

/**
 * The safe fetch takes its allow rules from the dispatcher (`createGuardedDispatcher` records them),
 * re-checks every redirect hop with them, and still drops sensitive headers between origins.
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
  return `error ${(error as Error).message}`;
};

describe('allow rules in the safe fetch', () => {
  let lab: Lab;
  const dispatchers: undici.Dispatcher[] = [];

  beforeAll(async () => {
    lab = await startAllowLab();
  });
  afterAll(async () => {
    await lab.close();
  });
  beforeEach(() => lab.reset());
  afterEach(async () => {
    await Promise.all(dispatchers.splice(0).map((dispatcher) => dispatcher.close()));
  });

  const models = (): AllowRule => ({
    origin: `http://models.internal:${lab.port}`,
    addresses: ['127.0.0.1'],
    label: 'models',
  });
  const fetchWith = (
    allow: AllowRules | undefined,
    options: Partial<SafeFetchOptions> = {},
  ): ((url: string, init?: RequestInit) => Promise<string>) => {
    const dispatcher = createGuardedDispatcher(undici, { resolve: lab.resolve, ...(allow ? { allow } : {}) });
    dispatchers.push(dispatcher);
    const safeFetch = createSafeFetch({ dispatcher, fetch: undici.fetch, ...options });
    return async (url, init) => {
      try {
        const response = await safeFetch(url, init as never);
        return `${response.status} ${await response.text()}`;
      } catch (error) {
        return outcome(error);
      }
    };
  };
  const redirect = (to: string) => `http://models.internal:${lab.port}/redirect?to=${encodeURIComponent(to)}`;

  it('#27 the rules come from the dispatcher: the URL check admits what the connector admits', async () => {
    await expect(
      fetchWith(createAllowRules([models()]))(`http://models.internal:${lab.port}/`),
    ).resolves.toBe('200 s4');
    expect(lab.counts.s4).toBe(1);
  });

  it('#28 a dispatcher without rules: the allowed origin is refused by form; one built by hand is refused at creation', async () => {
    await expect(fetchWith(undefined)(`http://models.internal:${lab.port}/`)).resolves.toBe('blocked host -');
    const foreign = new undici.Agent({
      connect: createGuardedConnect(undici.buildConnector, {
        resolve: lab.resolve,
        allow: createAllowRules([models()]),
      }),
    });
    dispatchers.push(foreign);
    // An Agent around the guarded connector built by hand carries no mark: refused at creation
    // (before 0.11.0 it was accepted, and its rules were invisible to the URL check).
    expect(() => createSafeFetch({ dispatcher: foreign, fetch: undici.fetch })).toThrow(
      'the dispatcher is not one createGuardedDispatcher returned',
    );
    expect(lab.counts.s4).toBe(0);
  });

  it('#18 a redirect from the allowed origin to a literal no rule allows is refused at the hop', async () => {
    const result = await fetchWith(createAllowRules([models()]))(redirect(`http://[::1]:${lab.port}/`));
    expect({ result, s4: lab.counts.s4, s6: lab.counts.s6 }).toEqual({
      result: 'blocked host -',
      s4: 1,
      s6: 0,
    });
  });

  it('#18 (the URL check alone) every hop after an allowed origin is checked again, before fetch is called', async () => {
    // A recording fetch: the connector cannot mask the URL check here, each rung has its own assertion.
    const calls: string[] = [];
    const recording = async (input: string | URL) => {
      calls.push(String(input));
      return calls.length === 1
        ? new Response(null, { status: 302, headers: { location: `http://[::1]:${lab.port}/` } })
        : new Response('reached');
    };
    const dispatcher = createGuardedDispatcher(undici, { allow: createAllowRules([models()]) });
    dispatchers.push(dispatcher);
    const safeFetch = createSafeFetch({ dispatcher, fetch: recording as never });
    const result = await safeFetch(`http://models.internal:${lab.port}/`).then(
      (response) => `${response.status}`,
      outcome,
    );
    expect({ result, calls }).toEqual({
      result: 'blocked host -',
      calls: [`http://models.internal:${lab.port}/`],
    });
  });

  it('#19 a redirect from the allowed origin to another name of the same address is refused by address', async () => {
    const result = await fetchWith(createAllowRules([models()]))(redirect('http://evil.test/'));
    expect({ result, s4: lab.counts.s4, s6: lab.counts.s6 }).toEqual({
      result: 'blocked address -',
      s4: 1,
      s6: 0,
    });
  });

  it('#20 between two allowed origins the sensitive headers are still dropped', async () => {
    const allow = createAllowRules([
      models(),
      { origin: `http://other.internal:${lab.port}`, addresses: ['::1'], label: 'other' },
    ]);
    const result = await fetchWith(allow, { sensitiveHeaders: ['x-api-key'] })(
      redirect(`http://other.internal:${lab.port}/`),
      { headers: { authorization: 'Bearer t', 'x-api-key': 'k' } },
    );
    const atOther = lab.seen.find((entry) => entry.server === 's6');
    expect({
      result,
      first: [lab.seen[0]?.headers.authorization, lab.seen[0]?.headers['x-api-key']],
      other: [atOther?.headers.authorization, atOther?.headers['x-api-key']],
    }).toEqual({ result: '200 s6', first: ['Bearer t', 'k'], other: [undefined, undefined] });
  });

  it('#21 a public page redirecting to an allowed origin is admitted (documented: rules belong on the own client)', async () => {
    const allow = createAllowRules([
      models(),
      // Stands in for "a public page": a second name on the same server.
      { origin: `http://pub.test:${lab.port}`, addresses: ['127.0.0.1'], label: 'pub' },
    ]);
    const result = await fetchWith(allow)(
      `http://pub.test:${lab.port}/redirect?to=${encodeURIComponent(`http://models.internal:${lab.port}/`)}`,
    );
    expect({ result, s4: lab.counts.s4 }).toEqual({ result: '200 s4', s4: 2 });
  });

  it('#29 rules from a second copy of the package are recognised and validated again', async () => {
    let foreign: AllowRules | undefined;
    jest.isolateModules(() => {
      const copy = require('./create-allow-rules') as typeof import('./create-allow-rules');
      foreign = copy.createAllowRules([models()]);
    });
    expect(foreign).toBeDefined();
    expect(Object.getPrototypeOf((foreign as AllowRules).match)).toBe(Function.prototype);
    await expect(fetchWith(foreign)(`http://models.internal:${lab.port}/`)).resolves.toBe('200 s4');
    expect(lab.counts.s4).toBe(1);
  });

  it('a rule scheme outside allowedSchemes is an exception at creation', () => {
    const dispatcher = createGuardedDispatcher(undici, { allow: createAllowRules([models()]) });
    dispatchers.push(dispatcher);
    expect(() => createSafeFetch({ dispatcher, allowedSchemes: ['https'] })).toThrow(
      'allow rule #0 ("models") names http:, outside allowedSchemes',
    );
  });

  it('a rule the safe fetch settings forbid is an exception at creation', () => {
    const dispatcher = createGuardedDispatcher(undici, { allow: createAllowRules([models()]) });
    dispatchers.push(dispatcher);
    expect(() => createSafeFetch({ dispatcher, extraBlockedSubnets: ['127.0.0.0/8'] })).toThrow(
      'allow rule #0 ("models"): 127.0.0.1/32 overlaps the extraBlockedSubnets entry "127.0.0.0/8" (127.0.0.0/8)',
    );
  });
});
