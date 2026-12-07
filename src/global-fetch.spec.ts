import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { buildConnector, Agent as UndiciAgent, fetch as undiciFetch } from 'undici';

import { BlockedDestinationError } from './blocked-destination.error';
import { createGuardedDispatcher } from './guarded-dispatcher';
import { createSafeFetch } from './safe-fetch';

/**
 * Node's built-in `fetch` (the undici bundled with Node, not the `undici` package) with a
 * dispatcher built from the `undici` package: the README says the guard works with the global
 * `fetch` too, as long as the `undici` package is installed for the dispatcher. The bundled undici
 * and the installed one are different versions (Node 24 bundles 7.x; the dev dependency is 7.10.0),
 * so this is the case a user of the global `fetch` gets.
 *
 * Every test counts the requests the loopback server received: a refusal must leave it at zero.
 */
type GlobalFetch = (input: string, init?: { dispatcher?: unknown; redirect?: string }) => Promise<Response>;
const globalFetch = globalThis.fetch as unknown as GlobalFetch;

/**
 * The refusal text the guarded connector produced. Under Jest the global fetch lives in Node's own
 * realm and the guard's error in the test's vm realm, so the bundled undici re-wraps the cause into a
 * plain `Error` with the same text (outside Jest the `BlockedDestinationError` arrives as is; the
 * consumer matrix, a real Node process, checks its `code`). The text is the guard's own, so it still
 * tells a refusal by the guard from any other failure.
 */
const refusalText = (error: unknown): string => String((error as { cause?: unknown }).cause ?? error);

describe("Node's global fetch with a guarded dispatcher from the undici package", () => {
  let server: Server;
  let port = 0;
  let requests: string[] = [];
  const closables: UndiciAgent[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      requests.push(`${req.headers.host ?? ''}${req.url ?? ''}`);
      if (req.url === '/to-metadata') {
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      }
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  beforeEach(() => {
    requests = [];
  });

  afterAll(async () => {
    await Promise.all(closables.map((closable) => closable.close()));
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const track = <T extends UndiciAgent>(agent: T): T => {
    closables.push(agent);
    return agent;
  };

  it('the global fetch is the built-in one, not the fetch of the undici package', () => {
    expect({ type: typeof globalFetch, same: (globalFetch as unknown) === undiciFetch }).toEqual({
      type: 'function',
      same: false,
    });
  });

  it('control: with a plain undici Agent the global fetch reaches the loopback server', async () => {
    const response = await globalFetch(`http://127.0.0.1:${port}/`, { dispatcher: track(new UndiciAgent()) });
    expect({ status: response.status, body: await response.text(), requests: requests.length }).toEqual({
      status: 200,
      body: 'ok',
      requests: 1,
    });
  });

  it('the literal 127.0.0.1 is refused in the connector; the server got no request', async () => {
    const dispatcher = track(
      createGuardedDispatcher({ Agent: UndiciAgent, buildConnector } as never, {
        allowedPorts: 'any',
      }) as UndiciAgent,
    );
    const failure = await globalFetch(`http://127.0.0.1:${port}/`, { dispatcher }).catch((e: unknown) => e);
    expect({ refusal: refusalText(failure), requests: requests.length }).toEqual({
      refusal: expect.stringContaining(
        'connection to "127.0.0.1" is blocked: address 127.0.0.1 is not public',
      ),
      requests: 0,
    });
  });

  it('a name resolving to 127.0.0.1 is refused in the guarded lookup; the server got no request', async () => {
    const dispatcher = track(
      createGuardedDispatcher({ Agent: UndiciAgent, buildConnector } as never, {
        allowedPorts: 'any',
        resolve: (_host, _options, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }]),
      }) as UndiciAgent,
    );
    const failure = await globalFetch(`http://loopback.example:${port}/`, { dispatcher }).catch(
      (e: unknown) => e,
    );
    expect({ refusal: refusalText(failure), requests: requests.length }).toEqual({
      refusal: expect.stringContaining(
        'name "loopback.example" resolves to the non-public address 127.0.0.1',
      ),
      requests: 0,
    });
  });

  it('createSafeFetch without `fetch` uses the global fetch: an allowed name is fetched, its redirect to 169.254.169.254 is refused', async () => {
    // An approved answer is routed to the loopback server (no network); the verdict stays the guard's:
    // the guarded lookup runs first, and only its approved answer is replaced.
    const routedConnector = (options: Parameters<typeof buildConnector>[0]) =>
      buildConnector({
        ...options,
        lookup: (host: string, lookupOptions: { all?: boolean }, callback: (...args: unknown[]) => void) =>
          (options as { lookup: (h: string, o: unknown, cb: (error: unknown) => void) => void }).lookup(
            host,
            lookupOptions,
            (error: unknown) => {
              if (error) {
                callback(error);
                return;
              }
              if (lookupOptions?.all) {
                callback(null, [{ address: '127.0.0.1', family: 4 }]);
                return;
              }
              callback(null, '127.0.0.1', 4);
            },
          ),
      } as never);
    const dispatcher = track(
      createGuardedDispatcher({ Agent: UndiciAgent, buildConnector: routedConnector } as never, {
        allowedPorts: 'any',
        resolve: (_host, _options, callback) => callback(null, [{ address: '93.184.215.14', family: 4 }]),
      }) as UndiciAgent,
    );
    const safeFetch = createSafeFetch({ dispatcher, allowedPorts: 'any' });
    const allowed = await safeFetch(`http://public.example:${port}/`);
    const allowedBody = await allowed.text();
    const refused = await safeFetch(`http://public.example:${port}/to-metadata`).catch((e: unknown) => e);
    expect({
      allowed: [allowed.status, allowedBody],
      refused:
        refused instanceof BlockedDestinationError ? (refused as BlockedDestinationError).hostname : refused,
      requests,
    }).toEqual({
      allowed: [200, 'ok'],
      refused: '169.254.169.254',
      requests: [`public.example:${port}/`, `public.example:${port}/to-metadata`],
    });
  });
});
