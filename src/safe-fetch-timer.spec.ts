import * as undici from 'undici';

import { createGuardedDispatcher } from './guarded-dispatcher';
import { createSafeFetch } from './safe-fetch';

/**
 * A call that fails before the request (an unparseable URL, a bad header, a signal that is not an
 * AbortSignal) leaves no `timeoutMs` timer behind: the timer is started only once the request can
 * be made, so a rejected input neither holds the process for 30 s nor shows up as an open handle.
 */
describe('createSafeFetch: no timer is left by input that fails before the request', () => {
  const dispatcher = createGuardedDispatcher(undici);
  afterAll(async () => {
    await dispatcher.destroy();
  });
  const timers = (): number =>
    process.getActiveResourcesInfo().filter((resource) => resource === 'Timeout').length;

  it.each([
    ['an unparseable URL', 'not a url', undefined],
    ['a header name with a space', 'https://example.com/', { headers: { 'bad header': 'x' } }],
    ['a signal that is not an AbortSignal', 'https://example.com/', { signal: {} as AbortSignal }],
  ])('%s: TypeError, and the number of live timers does not grow', async (_name, url, init) => {
    const safeFetch = createSafeFetch({ dispatcher, fetch: undici.fetch, timeoutMs: 60_000 });
    const before = timers();
    // By name: the TypeError comes from Node's realm, not from the test's.
    await expect(safeFetch(url, init)).rejects.toMatchObject({ name: 'TypeError' });
    await expect(safeFetch(url, init)).rejects.toMatchObject({ name: 'TypeError' });
    expect(timers()).toBe(before);
  });
});
