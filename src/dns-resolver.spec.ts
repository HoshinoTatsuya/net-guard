import dns = require('node:dns');

import { acquireSystemLookup } from './acquire-system-lookup';
import { BlockedDestinationError } from './blocked-destination.error';
import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { SYSTEM_LOOKUP } from './constants/system-lookup.constant';
import type { LookupCallback } from './guarded-lookup';
import { createGuardedLookup, guardedLookup } from './guarded-lookup';
import { netGuardState } from './net-guard-state';
import { netGuardStats } from './net-guard-stats';
import { nonPublicResolvedReason } from './non-public-resolved-reason';
import { systemLookupLimit } from './system-lookup-limit';
import { type FakeDnsServer, startFakeDnsServer } from './testing/fake-dns-server';

/** The whole lookup callback answer. */
const call = (
  lookup: (h: string, o: object, c: LookupCallback) => void,
  hostname: string,
  options: object = {},
) =>
  new Promise<{ error: NodeJS.ErrnoException | null; address: unknown }>((done) => {
    lookup(hostname, options, (error, address) => done({ error, address }));
  });

describe('the default resolver is c-ares (fake DNS on 127.0.0.1)', () => {
  let server: FakeDnsServer;
  let saved: string[] = [];

  beforeAll(async () => {
    server = await startFakeDnsServer({
      'public.example': ['93.184.216.34', '2606:2800:220:1::1'],
      'v4only.example': ['93.184.216.35'],
      'rebind.example': ['93.184.216.34', '10.0.0.5'],
      'xn--mxaaaheg2az3al.example': ['93.184.216.36'],
      'hung.example': 'silent',
    });
    saved = dns.getServers();
    // A new dns.Resolver does not see these servers: the package must pass them itself.
    dns.setServers([server.address]);
  });

  afterAll(async () => {
    dns.setServers(saved);
    await server.close();
  });

  beforeEach(() => {
    server.questions.length = 0;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('guardedLookup asks the DNS server itself by default (A and AAAA), getaddrinfo is not called', async () => {
    const system = jest.spyOn(dns, 'lookup');

    const result = await call(guardedLookup, 'public.example', { all: true });

    expect(result).toEqual({
      error: null,
      address: [
        { address: '93.184.216.34', family: 4 },
        { address: '2606:2800:220:1::1', family: 6 },
      ],
    });
    expect(server.questions.map(({ type }) => type).sort()).toEqual(['A', 'AAAA']);
    expect(system).not.toHaveBeenCalled();
  });

  it('one non-public address in the DNS answer is a rejection; no AAAA while A exists gives the A answer', async () => {
    const rebind = await call(guardedLookup, 'rebind.example', { all: true });
    expect((rebind.error as BlockedDestinationError).address).toBe('10.0.0.5');
    await expect(call(guardedLookup, 'v4only.example', {})).resolves.toEqual({
      error: null,
      address: '93.184.216.35',
    });
  });

  it('no such name (NXDOMAIN) gives ENOTFOUND, as dns.lookup does', async () => {
    expect((await call(guardedLookup, 'missing.example')).error?.code).toBe('ENOTFOUND');
  });

  it('family 4 asks only the A question', async () => {
    await call(guardedLookup, 'public.example', { family: 4 });
    expect(server.questions).toEqual([{ name: 'public.example', type: 'A' }]);
  });

  it('the name goes to DNS in its CHECKED form: lower case and punycode, not the raw string', async () => {
    // An IDN label: the Greek word for "example" in capital letters (U+03A0 U+0391 U+03A1 U+0391 U+0394 U+0395 U+0399 U+0393 U+039C U+0391).
    const result = await call(
      guardedLookup,
      '\u03a0\u0391\u03a1\u0391\u0394\u0395\u0399\u0393\u039c\u0391.Example',
      {},
    );

    expect(result).toEqual({ error: null, address: '93.184.216.36' });
    expect(new Set(server.questions.map(({ name }) => name))).toEqual(
      new Set(['xn--mxaaaheg2az3al.example']),
    );
  });

  it('the timeout CANCELS the c-ares query (cancel), not only releases the caller', async () => {
    const cancel = jest.spyOn(dns.Resolver.prototype, 'cancel');

    const { error } = await call(createGuardedLookup({ lookupTimeoutMs: 50 }), 'hung.example');

    expect({ code: error?.code, cancelled: cancel.mock.calls.length }).toEqual({
      code: 'ETIMEOUT',
      cancelled: 1,
    });
  });

  it('a hung lookup does not delay a neighbouring one: the healthy name answer arrives before the hung one times out', async () => {
    const order: string[] = [];
    const lookup = createGuardedLookup({ lookupTimeoutMs: 200 });
    const hung = call(lookup, 'hung.example').then(() => order.push('hung'));
    const healthy = call(lookup, 'public.example').then(() => order.push('healthy'));

    await Promise.all([hung, healthy]);

    expect(order).toEqual(['healthy', 'hung']);
  });

  it('an address literal does not go to DNS', async () => {
    await expect(call(guardedLookup, '93.184.216.34', { all: true })).resolves.toEqual({
      error: null,
      address: [{ address: '93.184.216.34', family: 4 }],
    });
    expect(server.questions).toEqual([]);
  });

  it('nonPublicResolvedReason uses the same c-ares by default; the timeout cancels the query', async () => {
    const cancel = jest.spyOn(dns.Resolver.prototype, 'cancel');

    await expect(nonPublicResolvedReason('rebind.example')).resolves.toContain('10.0.0.5');
    await expect(
      nonPublicResolvedReason('hung.example', undefined, { lookupTimeoutMs: 50 }),
    ).resolves.toContain('did not answer within 50 ms');
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('resolver: options', () => {
  it('resolve and resolver together, or an unknown resolver, is an exception at creation', () => {
    const resolve = (): undefined => undefined;
    expect(() => createGuardedLookup({ resolve, resolver: 'system' })).toThrow('both resolve and resolver');
    expect(() => createGuardedLookup({ resolver: 'bind' as never })).toThrow('unknown resolver');
    expect(() =>
      nonPublicResolvedReason('a.example', undefined, { resolver: 'bind' as never }),
    ).rejects.toThrow('unknown resolver');
  });

  it('a custom resolver also gets the normalized name', async () => {
    const names: string[] = [];
    const lookup = createGuardedLookup({
      resolve: (hostname, _options, callback) => {
        names.push(hostname);
        callback(null, [{ address: '93.184.216.34', family: 4 }]);
      },
    });
    // Same Greek IDN label as above.
    await call(lookup, 'Api.\u03a0\u0391\u03a1\u0391\u0394\u0395\u0399\u0393\u039c\u0391.Example.', {});
    expect(names).toEqual(['api.xn--mxaaaheg2az3al.example.']);
  });
});

describe('synchronous resolver exception', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('the error goes to the callback exactly once, the timer is cleared', async () => {
    jest.useFakeTimers();
    const calls: Array<string | undefined> = [];
    const lookup = createGuardedLookup({
      lookupTimeoutMs: 1_000,
      resolve: () => {
        throw Object.assign(new Error('broken'), { code: 'EBROKEN' });
      },
    });

    lookup('sync-throw.example', {}, (error) => calls.push(error?.code));
    jest.advanceTimersByTime(5_000);
    await Promise.resolve();
    jest.runAllTicks();

    expect({ calls, timers: jest.getTimerCount() }).toEqual({ calls: ['EBROKEN'], timers: 0 });
  });

  it('nonPublicResolvedReason: a synchronous throw of the built-in resolver is a rejection with a reason', async () => {
    jest.spyOn(dns.Resolver.prototype, 'resolve4').mockImplementation(() => {
      throw new Error('broken');
    });
    await expect(nonPublicResolvedReason('a.example', undefined, {})).resolves.toContain('broken');
    jest.restoreAllMocks();
  });
});

describe('system resolver (getaddrinfo): a process-wide ceiling', () => {
  const pending: Array<() => void> = [];

  beforeEach(() => {
    pending.length = 0;
    jest.spyOn(dns, 'lookup').mockImplementation(((
      _host: string,
      _options: unknown,
      callback: (e: null, a: dns.LookupAddress[]) => void,
    ) => {
      // A getaddrinfo that hangs: the pool thread is busy until it is "answered".
      pending.push(() => callback(null, [{ address: '93.184.216.34', family: 4 }]));
    }) as never);
  });

  afterEach(() => {
    for (const answer of pending.splice(0)) {
      answer();
    }
    jest.restoreAllMocks();
  });

  it('above the ceiling a lookup WAITS for a slot outside the pool: a getaddrinfo answer hands the slot to the waiter (previously an immediate rejection)', async () => {
    const lookup = createGuardedLookup({ resolver: 'system', lookupTimeoutMs: 5_000 });
    expect(systemLookupLimit()).toBe(1);

    const first = call(lookup, 'first.example');
    const second = call(lookup, 'second.example');
    await new Promise((done) => setImmediate(done));
    const whileFirstHung = {
      inFlight: netGuardStats().systemLookups.inFlight,
      waiting: netGuardStats().systemLookups.waiting,
      calls: (dns.lookup as unknown as jest.Mock).mock.calls.map(([host]) => host),
    };
    pending.shift()?.();
    pending.shift()?.();

    expect({
      whileFirstHung,
      first: (await first).address,
      second: (await second).address,
      after: {
        inFlight: netGuardStats().systemLookups.inFlight,
        waiting: netGuardStats().systemLookups.waiting,
      },
    }).toEqual({
      whileFirstHung: { inFlight: 1, waiting: 1, calls: ['first.example'] },
      first: '93.184.216.34',
      second: '93.184.216.34',
      after: { inFlight: 0, waiting: 0 },
    });
  });

  it('a waiter timeout removes it from the queue: it never reaches the pool, the slot from the answer returns to the shared count', async () => {
    const lookup = createGuardedLookup({ resolver: 'system', lookupTimeoutMs: 30 });
    const hung = call(lookup, 'hung.example');
    const waiting = await call(lookup, 'waiting.example');
    const queuedAfterTimeout = netGuardStats().systemLookups.waiting;
    const hungResult = await hung;
    pending.shift()?.();
    expect({
      hung: hungResult.error?.code,
      waiting: waiting.error?.code,
      queuedAfterTimeout,
      inFlight: netGuardStats().systemLookups.inFlight,
      calls: (dns.lookup as unknown as jest.Mock).mock.calls.map(([host]) => host),
    }).toEqual({
      hung: 'ETIMEOUT',
      waiting: NET_GUARD_ERROR_CODE.systemLookupBusy,
      queuedAfterTimeout: 0,
      inFlight: 0,
      calls: ['hung.example'],
    });
  });

  it('the timeout of a lookup that never left the queue names the cause: busy, never started, who holds the ceiling; a started one stays ETIMEOUT', async () => {
    const lookup = createGuardedLookup({ resolver: 'system', lookupTimeoutMs: 30 });
    const hung = call(lookup, 'hung.example');
    const waiting = await call(lookup, 'waiting.example');
    const hungResult = await hung;
    pending.shift()?.();
    expect({
      hung: [hungResult.error?.code, hungResult.error?.message],
      waiting: [
        waiting.error?.code,
        (waiting.error as NodeJS.ErrnoException & { hostname?: string })?.hostname,
      ],
    }).toEqual({
      hung: ['ETIMEOUT', 'resolver did not answer within 30 ms: hung.example'],
      waiting: [NET_GUARD_ERROR_CODE.systemLookupBusy, 'waiting.example'],
    });
    expect(waiting.error?.message).toMatch(
      /^system resolver is busy: the lookup waited \d+ ms for a getaddrinfo slot and never started; 1 lookup\(s\) hold the ceiling of 1 \(UV_THREADPOOL_SIZE=\S+\) until getaddrinfo answers them: waiting\.example$/,
    );
  });

  it('a full waiting queue gives an immediate ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY, the refused counter grows', async () => {
    const state = netGuardState();
    const lookup = createGuardedLookup({ resolver: 'system', lookupTimeoutMs: 5_000 });
    const hung = call(lookup, 'hung.example');
    const fillers = Array.from({ length: SYSTEM_LOOKUP.maxWaiting }, () => () => undefined);
    state.systemWaiting?.push(...fillers);
    const before = netGuardStats().systemLookups.refused;
    try {
      const busy = await call(lookup, 'busy.example');
      expect({
        code: busy.error?.code,
        refused: netGuardStats().systemLookups.refused - before,
      }).toEqual({ code: NET_GUARD_ERROR_CODE.systemLookupBusy, refused: 1 });
    } finally {
      state.systemWaiting?.splice(0, state.systemWaiting.length);
      pending.shift()?.();
      await hung;
    }
  });

  it('nonPublicResolvedReason with resolver: system uses the same queue: it waits and is removed by its own timeout', async () => {
    const lookup = createGuardedLookup({ resolver: 'system', lookupTimeoutMs: 5_000 });
    const hung = call(lookup, 'hung.example');
    await expect(
      nonPublicResolvedReason('next.example', undefined, { resolver: 'system', lookupTimeoutMs: 30 }),
    ).resolves.toMatch(/^name "next\.example" did not resolve: system resolver is busy: .* never started/);
    expect(netGuardStats().systemLookups.waiting).toBe(0);
    pending.shift()?.();
    await hung;
  });
});

describe('system lookup ceiling', () => {
  it.each([
    [undefined, 1],
    ['1', 1],
    ['2', 1],
    ['3', 1],
    ['4', 1],
    ['5', 2],
    ['8', 3],
    ['64', 31],
    ['5000', 511],
    ['0', 1],
    ['abc', 1],
  ])('UV_THREADPOOL_SIZE=%p → %p', (size, limit) => {
    expect(systemLookupLimit(size === undefined ? {} : { UV_THREADPOOL_SIZE: size })).toBe(limit);
  });

  it("slot release is idempotent: a double call does not give away somebody else's slot", () => {
    const state = netGuardState();
    const before = state.systemInFlight;
    const release = acquireSystemLookup(before + 2);
    const other = acquireSystemLookup(before + 2);
    release?.();
    release?.();
    expect(state.systemInFlight).toBe(before + 1);
    other?.();
    expect(state.systemInFlight).toBe(before);
  });

  it('the state is shared by copies of the package in the process (key in globalThis)', () => {
    let copy: typeof netGuardState | undefined;
    jest.isolateModules(() => {
      copy = (require('./net-guard-state') as { netGuardState: typeof netGuardState }).netGuardState;
    });
    expect(copy).not.toBe(netGuardState);
    expect(copy?.()).toBe(netGuardState());
  });
});

describe('BlockedDestinationError: rejection step', () => {
  it('host by default', () => {
    expect(new BlockedDestinationError('a', 'b').stage).toBe('host');
  });
});
