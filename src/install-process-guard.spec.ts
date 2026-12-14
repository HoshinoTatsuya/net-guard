import http = require('node:http');
import https = require('node:https');

import type { AddressInfo } from 'node:net';

import * as undici from 'undici';

import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { UNDICI_DISPATCHER_SLOTS } from './constants/undici-dispatcher-slots.constant';
import { createAllowRules } from './create-allow-rules';
import { fetchRealmGlobal } from './fetch-realm-global';
import { installProcessGuard } from './install-process-guard';
import type { ProcessGuard } from './types/process-guard.type';

/**
 * The process-wide guard: Node's built-in fetch and the fetch of the undici package (global
 * dispatcher), http/https requests without an agent (global agents). Every refusal is checked at the
 * loopback server too: a refused request must leave it without a single connection.
 *
 * Under Jest the built-in fetch belongs to the main realm and reads the main realm's dispatcher slots,
 * not this vm context's; the guard writes both, which is what these tests run through. On Node 26 the
 * built-in fetch reads the second slot, which undici 7 alone never writes: the slot assertion below
 * holds that here, and the consumer matrix runs the same clients on Node 24 and Node 26.
 */
type Outcome = 'reached' | string;

const outcome = (error: unknown): Outcome => {
  const cause = (error as { cause?: { code?: string; message?: string } }).cause;
  const code = cause?.code ?? (error as { code?: string }).code;
  if (code !== undefined) {
    return code;
  }
  // Under Jest the built-in fetch re-wraps the guard's error from another realm: the text is the guard's.
  return /is blocked/.test(String(cause?.message ?? error))
    ? NET_GUARD_ERROR_CODE.blockedDestination
    : String(error);
};

const httpGet = (module: typeof http | typeof https, url: string): Promise<Outcome> =>
  new Promise((resolve) => {
    module
      .get(url, (response) => {
        response.resume();
        resolve('reached');
      })
      .on('error', (error) => resolve(outcome(error)));
  });

describe('installProcessGuard', () => {
  let server: http.Server;
  let base = '';
  let connections = 0;
  let installed: ProcessGuard<undici.Agent> | undefined;

  beforeAll(async () => {
    server = http.createServer((_req, res) => res.end('ok'));
    server.on('connection', () => {
      connections += 1;
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    connections = 0;
  });

  afterEach(async () => {
    installed?.restore();
    await installed?.dispatcher.close();
    installed?.agents.http.destroy();
    installed?.agents.https.destroy();
    installed = undefined;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const clients = async (): Promise<Record<string, Outcome>> => ({
    builtInFetch: await fetch(base).then(
      () => 'reached',
      (error: unknown) => outcome(error),
    ),
    undiciFetch: await undici.fetch(base).then(
      () => 'reached',
      (error: unknown) => outcome(error),
    ),
    http: await httpGet(http, base),
    https: await httpGet(https, base.replace('http:', 'https:')),
  });

  it('control: without the guard the built-in fetch, the undici fetch and http reach the server', async () => {
    const reached = await clients();
    expect({
      builtInFetch: reached.builtInFetch,
      undiciFetch: reached.undiciFetch,
      http: reached.http,
    }).toEqual({
      builtInFetch: 'reached',
      undiciFetch: 'reached',
      http: 'reached',
    });
  });

  it('every process-wide client refuses the literal 127.0.0.1; the server got no connection', async () => {
    installed = await installProcessGuard(undici, { allowedPorts: 'any' });
    expect({ ...(await clients()), connections }).toEqual({
      builtInFetch: NET_GUARD_ERROR_CODE.blockedDestination,
      undiciFetch: NET_GUARD_ERROR_CODE.blockedDestination,
      http: NET_GUARD_ERROR_CODE.blockedDestination,
      https: NET_GUARD_ERROR_CODE.blockedDestination,
      connections: 0,
    });
  });

  it('both dispatcher slots of the realm the built-in fetch reads hold the guard (Node 26 reads the second)', async () => {
    installed = await installProcessGuard(undici, {});
    const realm = fetchRealmGlobal() as Record<symbol, unknown>;
    expect({
      second: realm[UNDICI_DISPATCHER_SLOTS.v2] === installed.dispatcher,
      first: realm[UNDICI_DISPATCHER_SLOTS.v1] === installed.dispatcher,
      httpAgent: http.globalAgent === installed.agents.http,
      httpsAgent: https.globalAgent === installed.agents.https,
    }).toEqual({ second: true, first: true, httpAgent: true, httpsAgent: true });
  });

  it('an undici whose setGlobalDispatcher fills only the second slot (8.0.0): the first gets its Dispatcher1Wrapper', async () => {
    const realm = fetchRealmGlobal() as Record<symbol, unknown>;
    class Wrapper {
      constructor(readonly wrapped: undici.Agent) {}
      dispatch(options: never, handler: never): boolean {
        return this.wrapped.dispatch(options, handler);
      }
    }
    const secondOnly = {
      ...undici,
      Dispatcher1Wrapper: Wrapper,
      setGlobalDispatcher: (dispatcher: undici.Agent): void => {
        // As undici 8.0.0 does it: the second slot only, writable.
        Object.defineProperty(globalThis, UNDICI_DISPATCHER_SLOTS.v2, {
          value: dispatcher,
          writable: true,
          configurable: true,
        });
      },
    };
    installed = await installProcessGuard(secondOnly as never, { allowedPorts: 'any' });
    const first = realm[UNDICI_DISPATCHER_SLOTS.v1];
    expect({
      wrapper: first instanceof Wrapper && first.wrapped === installed.dispatcher,
      builtInFetch: await fetch(base).then(
        () => 'reached',
        (error: unknown) => outcome(error),
      ),
      connections,
    }).toEqual({ wrapper: true, builtInFetch: NET_GUARD_ERROR_CODE.blockedDestination, connections: 0 });
  });

  it("the caller's onBlocked gets the real refusals and none of the probes", async () => {
    const targets: string[] = [];
    installed = await installProcessGuard(undici, {
      allowedPorts: 'any',
      onBlocked: (e) => targets.push(e.target),
    });
    const afterInstall = [...targets];
    await clients();
    expect({ afterInstall, afterRequests: targets }).toEqual({
      afterInstall: [],
      afterRequests: ['127.0.0.1', '127.0.0.1', '127.0.0.1', '127.0.0.1'],
    });
  });

  it('an allow rule admits its origin through the process-wide clients', async () => {
    installed = await installProcessGuard(undici, {
      allow: createAllowRules([{ origin: base, label: 'lab' }]),
    });
    const reached = await clients();
    expect({
      builtInFetch: reached.builtInFetch,
      undiciFetch: reached.undiciFetch,
      http: reached.http,
    }).toEqual({
      builtInFetch: 'reached',
      undiciFetch: 'reached',
      http: 'reached',
    });
  });

  it('restore() puts back the slots and the global agents: the clients reach the server again', async () => {
    const realm = fetchRealmGlobal() as Record<symbol, unknown>;
    const before = {
      first: realm[UNDICI_DISPATCHER_SLOTS.v1],
      second: realm[UNDICI_DISPATCHER_SLOTS.v2],
      http: http.globalAgent,
      https: https.globalAgent,
    };
    installed = await installProcessGuard(undici, { allowedPorts: 'any' });
    installed.restore();
    const reached = await clients();
    expect({
      first: realm[UNDICI_DISPATCHER_SLOTS.v1] === before.first,
      second: realm[UNDICI_DISPATCHER_SLOTS.v2] === before.second,
      http: http.globalAgent === before.http,
      https: https.globalAgent === before.https,
      builtInFetch: reached.builtInFetch,
      httpReached: reached.http,
    }).toEqual({
      first: true,
      second: true,
      http: true,
      https: true,
      builtInFetch: 'reached',
      httpReached: 'reached',
    });
  });

  it('a client that does not go through the guard: the promise rejects and nothing stays installed', async () => {
    const before = { http: http.globalAgent, https: https.globalAgent };
    // The package's fetch is replaced by one that never touches the global dispatcher: its probe is not
    // refused by the guard, so the installation must fail closed and put everything back.
    const unguardedFetch = async (): Promise<{ body: null }> => ({ body: null });
    const failure = await installProcessGuard({ ...undici, fetch: unguardedFetch }, {}).catch(
      (e: unknown) => e,
    );
    expect({
      code: (failure as { code?: string }).code,
      names: String((failure as Error).message).includes('the fetch of the undici package'),
      http: http.globalAgent === before.http,
      https: https.globalAgent === before.https,
      builtInFetch: await fetch(base).then(
        () => 'reached',
        (error: unknown) => outcome(error),
      ),
    }).toEqual({
      code: NET_GUARD_ERROR_CODE.processGuardUnverified,
      names: true,
      http: true,
      https: true,
      builtInFetch: 'reached',
    });
  });

  it('a value that is not the undici module is refused', async () => {
    await expect(installProcessGuard({} as never)).rejects.toThrow(/setGlobalDispatcher is missing/);
  });
});
