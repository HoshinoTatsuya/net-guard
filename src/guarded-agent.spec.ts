import type { LookupAddress, LookupOptions } from 'node:dns';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { Agent, createServer, get, type IncomingMessage, type RequestOptions, type Server } from 'node:http';
import { Agent as HttpsAgent, get as httpsGet } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BlockedDestinationError } from './blocked-destination.error';
import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { createGuardedHttpAgent, createGuardedHttpsAgent } from './guarded-agent';
import type { LookupCallback, ResolveAllAddresses } from './guarded-lookup';
import { guardedLookup } from './guarded-lookup';

/** A resolver without network: name -> addresses; an unknown name gives ENOTFOUND. Records the names. */
const fakeResolver = (table: Record<string, LookupAddress[]>) => {
  const names: string[] = [];
  const resolve: ResolveAllAddresses = (hostname, _options, callback) => {
    names.push(hostname);
    setImmediate(() => {
      const addresses = table[hostname];
      if (addresses === undefined) {
        callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }), []);
        return;
      }
      callback(null, addresses);
    });
  };
  return { resolve, names };
};

const TABLE: Record<string, LookupAddress[]> = {
  'loopback.example': [{ address: '127.0.0.1', family: 4 }],
};

/** A lookup without the guard: the one a consumer could pass in the request settings. */
const unguardedLookup = (hostname: string, options: LookupOptions, callback: LookupCallback): void => {
  const address = TABLE[hostname]?.[0];
  if (address === undefined) {
    callback(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }), []);
  } else if (options.all) {
    callback(null, [address]);
  } else {
    callback(null, address.address, address.family);
  }
};

/** A request error in one line: the code and, for a guard rejection, the rejected address. */
const describeError = (error: NodeJS.ErrnoException): string =>
  error instanceof BlockedDestinationError ? `error ${error.code} ${error.address}` : `error ${error.code}`;

/** A request outcome in one line: `status 200` or an error. */
const httpRequest = (target: string | RequestOptions, options: RequestOptions) =>
  new Promise<string>((done) => {
    const onResponse = (response: IncomingMessage): void => {
      response.resume();
      response.on('end', () => done(`status ${response.statusCode}`));
    };
    const request =
      typeof target === 'string'
        ? get(target, options, onResponse)
        : get({ ...target, ...options }, onResponse);
    request.on('error', (error: NodeJS.ErrnoException) => done(describeError(error)));
  });

describe('createGuardedHttpAgent: a real server on 127.0.0.1', () => {
  let server: Server;
  let port = 0;
  let connections = 0;

  beforeAll(async () => {
    server = createServer((_, response) => response.end('ok'));
    server.on('connection', () => {
      connections++;
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((done) => server.close(() => done()));
  });

  beforeEach(() => {
    connections = 0;
  });

  it('control: an Agent with only guardedLookup LETS the literal 127.0.0.1 through: net does not call lookup', async () => {
    // This case is the reason the agent exists: without the control, "0 connections" below
    // would be indistinguishable from "the fixture does not connect at all".
    await expect(
      httpRequest(`http://127.0.0.1:${port}/`, { agent: new Agent({ lookup: guardedLookup }) }),
    ).resolves.toBe('status 200');
    expect(connections).toBe(1);
  });

  it.each([
    ['127.0.0.1', '127.0.0.1'],
    // WHATWG URL writes a mapped address in hexadecimal.
    ['[::ffff:127.0.0.1]', '::ffff:7f00:1'],
    ['[::1]', '::1'],
  ])('literal %s: rejection before connecting, zero connections at the server', async (host, address) => {
    const result = await httpRequest(`http://${host}:${port}/`, { agent: createGuardedHttpAgent() });

    expect(result).toBe(`error ${NET_GUARD_ERROR_CODE.blockedDestination} ${address}`);
    expect(connections).toBe(0);
  });

  it('a name resolving to 127.0.0.1: rejection through the guarded lookup', async () => {
    const { resolve } = fakeResolver(TABLE);

    await expect(
      httpRequest(`http://loopback.example:${port}/`, {
        agent: createGuardedHttpAgent({ resolve, allowedPorts: 'any' }),
      }),
    ).resolves.toBe(`error ${NET_GUARD_ERROR_CODE.blockedDestination} 127.0.0.1`);
    expect(connections).toBe(0);
  });

  it('a lookup in the request settings does not replace the guard; control: without the agent the same lookup reaches the server', async () => {
    const { resolve } = fakeResolver(TABLE);
    const url = `http://loopback.example:${port}/`;

    await expect(
      httpRequest(url, {
        agent: createGuardedHttpAgent({ resolve, allowedPorts: 'any' }),
        lookup: unguardedLookup,
      }),
    ).resolves.toBe(`error ${NET_GUARD_ERROR_CODE.blockedDestination} 127.0.0.1`);
    expect(connections).toBe(0);
    await expect(httpRequest(url, { agent: new Agent(), lookup: unguardedLookup })).resolves.toBe(
      'status 200',
    );
    expect(connections).toBe(1);
  });

  it('a name goes to the policy resolver instead of being rejected by the literal check: a resolver error is passed as is', async () => {
    const { resolve, names } = fakeResolver(TABLE);

    await expect(
      httpRequest(`http://missing.example:${port}/`, {
        agent: createGuardedHttpAgent({ resolve, allowedPorts: 'any' }),
      }),
    ).resolves.toBe('error ENOTFOUND');
    expect({ names, connections }).toEqual({ names: ['missing.example'], connections: 0 });
  });

  it('createGuardedHttpsAgent: a literal is rejected before TCP; control: a plain https.Agent connects', async () => {
    const httpsRequest = (agent: HttpsAgent) =>
      new Promise<string>((done) => {
        httpsGet(`https://127.0.0.1:${port}/`, { agent }, (response) => {
          response.resume();
          done(`status ${response.statusCode}`);
        }).on('error', (error: NodeJS.ErrnoException) => done(describeError(error)));
      });

    await expect(httpsRequest(createGuardedHttpsAgent())).resolves.toBe(
      `error ${NET_GUARD_ERROR_CODE.blockedDestination} 127.0.0.1`,
    );
    expect(connections).toBe(0);
    // The server is HTTP, the TLS handshake will not complete, but the TCP connection will happen.
    await httpsRequest(new HttpsAgent());
    expect(connections).toBe(1);
  });

  it('a public target with a request path reaches the server: the request path is not a unix socket (external audit, claim 1)', async () => {
    // The guard gives its verdict before the base createConnection; an approved connection
    // is routed to the fixture server (there is no outside network). It records what the agent
    // passed to the base createConnection.
    const base = Agent.prototype.createConnection;
    const asked: Array<{ host: unknown; path: unknown }> = [];
    jest.spyOn(Agent.prototype, 'createConnection').mockImplementation(function (
      this: Agent,
      options,
      callback,
    ) {
      asked.push({ host: options.host, path: options.path });
      return base.call(this, { ...options, host: '127.0.0.1', port, lookup: undefined }, callback);
    });
    const result = await httpRequest('http://93.184.216.34/api/v1?x=1', { agent: createGuardedHttpAgent() });
    expect({ result, asked, connections }).toEqual({
      result: 'status 200',
      asked: [{ host: '93.184.216.34', path: null }],
      connections: 1,
    });
  });

  it('agent settings reach the Agent, but the policy and a foreign lookup do not', () => {
    const agent = createGuardedHttpAgent({ maxSockets: 3, extraBlockedSubnets: ['93.184.216.0/24'] });
    const { options } = agent as unknown as { options: Record<string, unknown> };

    expect({
      maxSockets: agent.maxSockets,
      extra: 'extraBlockedSubnets' in options,
      lookupGuarded: typeof options.lookup === 'function' && options.lookup !== guardedLookup,
    }).toEqual({ maxSockets: 3, extra: false, lookupGuarded: true });
  });

  it('a typo in the policy is an exception when the agent is created', () => {
    expect(() => createGuardedHttpAgent({ extraBlockedSubnets: ['10.0.0.0/8/extra'] })).toThrow(
      'Invalid subnet',
    );
  });
});

describe('createGuardedHttpAgent: socketPath (unix socket) is rejected', () => {
  let server: Server;
  let directory = '';
  let socketPath = '';
  let connections = 0;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'net-guard-'));
    socketPath = join(directory, 's.sock');
    server = createServer((_, response) => response.end('ok'));
    server.on('connection', () => {
      connections++;
    });
    await new Promise<void>((done) => server.listen(socketPath, done));
  });

  afterAll(async () => {
    // The server removes the socket file on close; the directory is removed without recursion.
    await new Promise<void>((done) => server.close(() => done()));
    rmdirSync(directory);
  });

  it('a request through socketPath: rejection, zero connections; control: a plain Agent gets through', async () => {
    await expect(httpRequest({ socketPath, path: '/' }, { agent: createGuardedHttpAgent() })).resolves.toBe(
      `error ${NET_GUARD_ERROR_CODE.blockedDestination} undefined`,
    );
    expect(connections).toBe(0);
    await expect(httpRequest({ socketPath, path: '/' }, { agent: new Agent() })).resolves.toBe('status 200');
    expect(connections).toBe(1);
  });
});
