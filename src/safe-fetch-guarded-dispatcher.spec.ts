import * as undici from 'undici';

import { GUARDED_DISPATCHER_BRAND } from './constants/guarded-dispatcher-brand.constant';
import { createGuardedConnect } from './guarded-connect';
import { createGuardedDispatcher } from './guarded-dispatcher';
import { createSafeFetch } from './safe-fetch';

/**
 * The safe fetch accepts only a dispatcher whose connector is the guard: `createGuardedDispatcher`
 * marks every dispatcher it returns, `compose()` keeps the mark (undici returns a Proxy over the
 * same Agent), and a plain `undici.Agent` (DNS and rebinding unchecked) is an exception at creation.
 */
describe('createSafeFetch: the dispatcher must be a guarded one', () => {
  const dispatchers: Array<{ destroy(): Promise<void> }> = [];
  afterAll(async () => {
    await Promise.all(dispatchers.map((dispatcher) => dispatcher.destroy()));
  });
  const track = <D extends { destroy(): Promise<void> }>(dispatcher: D): D => {
    dispatchers.push(dispatcher);
    return dispatcher;
  };

  it('a plain undici Agent is refused at creation', () => {
    const plain = track(new undici.Agent());
    expect(() => createSafeFetch({ dispatcher: plain, fetch: undici.fetch })).toThrow(
      'createSafeFetch: the dispatcher is not one createGuardedDispatcher returned',
    );
  });

  it('an Agent with the guarded connector built by hand is refused too: use createGuardedDispatcher', () => {
    const byHand = track(new undici.Agent({ connect: createGuardedConnect(undici.buildConnector) }));
    expect(() => createSafeFetch({ dispatcher: byHand, fetch: undici.fetch })).toThrow(
      'createGuardedDispatcher(undici, { agent, connect',
    );
  });

  it.each([
    ['an empty object', {}],
    ['a function', () => undefined],
    ['a string', 'dispatcher'],
  ])('%s is refused', (_name, dispatcher) => {
    expect(() => createSafeFetch({ dispatcher, fetch: undici.fetch })).toThrow(
      'the dispatcher is not one createGuardedDispatcher returned',
    );
  });

  it('a dispatcher from createGuardedDispatcher, with and without rules, is accepted', () => {
    const guarded = track(createGuardedDispatcher(undici));
    expect(() => createSafeFetch({ dispatcher: guarded, fetch: undici.fetch })).not.toThrow();
    expect((guarded as unknown as Record<symbol, unknown>)[GUARDED_DISPATCHER_BRAND]).toBe(true);
  });

  it('compose() of a guarded dispatcher keeps the mark and the guard', async () => {
    const guarded = track(createGuardedDispatcher(undici, { allowedPorts: 'any' }));
    const composed = guarded.compose(undici.interceptors.retry({ maxRetries: 0 }));
    const safeFetch = createSafeFetch({ dispatcher: composed, fetch: undici.fetch, allowedPorts: 'any' });
    // The connector still refuses: the loopback literal never reaches a socket.
    const failure = await undici
      .request('http://127.0.0.1:9/', { dispatcher: composed })
      .catch((error: unknown) => error as Error);
    expect((failure as Error & { code?: string }).code).toBe('ERR_NET_GUARD_BLOCKED_DESTINATION');
    expect(typeof safeFetch).toBe('function');
  });

  it('the mark is a Symbol.for key: a guarded dispatcher from another copy of the package is recognised', () => {
    expect(GUARDED_DISPATCHER_BRAND).toBe(Symbol.for('@hoshinotatsuya/net-guard/guarded-dispatcher'));
  });
});
