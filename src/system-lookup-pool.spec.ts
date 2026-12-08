import dns from 'node:dns';

import { createGuardedLookup } from './guarded-lookup';
import { netGuardState } from './net-guard-state';
import { netGuardStats } from './net-guard-stats';

/**
 * libuv reads `UV_THREADPOOL_SIZE` once, at the first use of its pool; the ceiling of system lookups is
 * read once too, at the first system lookup (`systemLookupPool`). Each spec file has its own global
 * object, so the shared state starts empty here.
 */
describe('the system lookup ceiling is read once, at the first system lookup', () => {
  const saved = process.env.UV_THREADPOOL_SIZE;
  const pending: Array<() => void> = [];

  beforeEach(() => {
    jest.spyOn(dns, 'lookup').mockImplementation(((
      _host: string,
      _options: unknown,
      callback: (e: null, a: dns.LookupAddress[]) => void,
    ) => {
      // A getaddrinfo that holds its pool thread until it is answered.
      pending.push(() => callback(null, [{ address: '93.184.216.34', family: 4 }]));
    }) as never);
  });

  afterEach(() => {
    for (const answer of pending.splice(0)) {
      answer();
    }
    if (saved === undefined) {
      delete process.env.UV_THREADPOOL_SIZE;
    } else {
      process.env.UV_THREADPOOL_SIZE = saved;
    }
  });

  const lookupMany = (names: string[]): void => {
    const lookup = createGuardedLookup({ resolver: 'system', lookupTimeoutMs: 5_000 });
    for (const name of names) {
      lookup(name, { all: true }, () => undefined);
    }
  };

  it('a value set before the first lookup counts (stats do not fix it); a later change does not raise the ceiling', async () => {
    process.env.UV_THREADPOOL_SIZE = '4';
    const beforeAnyLookup = netGuardStats().systemLookups.limit;
    expect(netGuardState().systemPool).toBeUndefined();

    // Set in code before the pool was used: libuv still takes it (measured in systemLookupPool's doc).
    process.env.UV_THREADPOOL_SIZE = '8';
    lookupMany(['a.example', 'b.example', 'c.example', 'd.example']);
    await new Promise((done) => setImmediate(done));
    const atFirstLookups = { ...netGuardStats().systemLookups };

    // Set after the pool started: libuv keeps 8 threads, so the ceiling stays 3.
    process.env.UV_THREADPOOL_SIZE = '64';
    lookupMany(['e.example', 'f.example']);
    await new Promise((done) => setImmediate(done));
    const afterChange = { ...netGuardStats().systemLookups };

    expect({ beforeAnyLookup, atFirstLookups, afterChange, pool: netGuardState().systemPool }).toEqual({
      beforeAnyLookup: 1,
      atFirstLookups: { inFlight: 3, limit: 3, waiting: 1, refused: 0 },
      afterChange: { inFlight: 3, limit: 3, waiting: 3, refused: 0 },
      pool: { size: 8, limit: 3 },
    });
  });
});
