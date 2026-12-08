import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';

import { BlockedDestinationError } from './blocked-destination.error';
import type { ConnectionGuardOptions } from './connection-guard-options';
import { GUARD_OPTION_KEYS } from './constants/guard-option-keys.constant';
import { createAllowRules } from './create-allow-rules';
import { createGuardedHttpAgent, createGuardedHttpsAgent } from './guarded-agent';
import { createGuardedConnect } from './guarded-connect';
import type { LookupCallback, ResolveAllAddresses } from './guarded-lookup';
import type { AllowedEvent } from './types/allowed-event.type';
import type { BlockedEvent } from './types/blocked-event.type';

/**
 * Every guard option passed to an agent or a connector MUST reach the
 * check: a key lost on the way silently turns off the consumer policy
 * (its subnets, zones, NSP, resolver, timeout, hook, ports), and the request goes out
 * with the built-in policy. Every key has its own assertion with the control "without
 * the option it behaves differently".
 */
type Created = {
  connect: (host: string, port: number) => Promise<Error | 'connected'>;
  /** The options the underlying connection was created with. */
  options: () => object;
  /** The options of the client itself (agent / buildConnector): guard options must not go there. */
  clientOptions: () => object;
};

/** An agent with an intercepted underlying connection: "connected" means the guard let it through. */
const viaAgent =
  (
    factory: typeof createGuardedHttpAgent | typeof createGuardedHttpsAgent,
    base: typeof HttpAgent | typeof HttpsAgent,
  ) =>
  (options: ConnectionGuardOptions): Created => {
    let seen: object = {};
    jest.spyOn(base.prototype, 'createConnection').mockImplementation(((connectOptions: object) => {
      seen = connectOptions;
      return { fake: true };
    }) as never);
    const agent = factory(options) as unknown as {
      createConnection: (o: object, cb: (e: Error | null) => void) => unknown;
    };
    return {
      connect: (host, port) =>
        new Promise((done) => {
          const socket = agent.createConnection({ host, port }, (error) => done(error ?? 'connected'));
          if (socket !== undefined) {
            done('connected');
          }
        }),
      options: () => seen,
      clientOptions: () => (agent as unknown as { options: object }).options,
    };
  };

/** An undici connector over a fake buildConnector. */
const viaConnector = (options: ConnectionGuardOptions): Created => {
  let built: Record<string, unknown> = {};
  const connector = createGuardedConnect((buildOptions: Record<string, unknown>) => {
    built = buildOptions;
    return (_o: unknown, callback: (e: Error | null, s: unknown) => void) => callback(null, {});
  }, options);
  return {
    connect: (host, port) =>
      new Promise((done) => {
        connector({ hostname: host, protocol: 'http:', port: String(port) }, (error) =>
          done(error ?? 'connected'),
        );
      }),
    options: () => built,
    clientOptions: () => built,
  };
};

/** One literal rule per scheme: the agents connect as http: or https:, the connector here as http:. */
const BILLING = [
  { origin: 'http://10.0.0.5:8080', label: 'billing' },
  { origin: 'https://10.0.0.5:8080', label: 'billing-tls' },
];

const CLIENTS: ReadonlyArray<readonly [string, (options: ConnectionGuardOptions) => Created]> = [
  ['http.Agent', viaAgent(createGuardedHttpAgent, HttpAgent)],
  ['https.Agent', viaAgent(createGuardedHttpsAgent, HttpsAgent)],
  ['undici connect', viaConnector],
];

/** Call the guarded lookup that the client would pass to net.connect. */
const lookupVia = (created: Created, hostname: string) =>
  new Promise<NodeJS.ErrnoException | null>((done) => {
    const { lookup } = created.options() as { lookup: (h: string, o: object, c: LookupCallback) => void };
    lookup(hostname, {}, (error) => done(error));
  });

const blocked = (result: Error | 'connected'): string =>
  result instanceof BlockedDestinationError
    ? `blocked:${result.stage}`
    : result === 'connected'
      ? result
      : String(result);

describe.each(CLIENTS)('%s: guard options reach the check', (_name, create) => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('the list of guard keys did not degenerate', () => {
    expect(GUARD_OPTION_KEYS.length).toBe(10);
  });

  it('extraBlockedSubnets', async () => {
    expect(
      blocked(await create({ extraBlockedSubnets: ['93.184.216.0/24'] }).connect('93.184.216.34', 80)),
    ).toBe('blocked:host');
    expect(blocked(await create({}).connect('93.184.216.34', 80))).toBe('connected');
  });

  it('extraBlockedNameSuffixes', async () => {
    expect(blocked(await create({ extraBlockedNameSuffixes: ['acme'] }).connect('git.acme', 80))).toBe(
      'blocked:host',
    );
    expect(blocked(await create({}).connect('git.acme', 80))).toBe('connected');
  });

  it('extraNat64Prefixes', async () => {
    const metadataViaNsp = '2a00:1450:64::a9fe:a9fe';
    expect(
      blocked(await create({ extraNat64Prefixes: ['2a00:1450:64::/96'] }).connect(metadataViaNsp, 80)),
    ).toBe('blocked:host');
    expect(blocked(await create({}).connect(metadataViaNsp, 80))).toBe('connected');
  });

  it('allowedPorts', async () => {
    expect(blocked(await create({ allowedPorts: [8443] }).connect('93.184.216.34', 8443))).toBe('connected');
    expect(blocked(await create({}).connect('93.184.216.34', 8443))).toBe('blocked:port');
    expect(blocked(await create({ allowedPorts: 'any' }).connect('93.184.216.34', 6379))).toBe('connected');
  });

  it('onBlocked', async () => {
    const events: BlockedEvent[] = [];
    await create({ onBlocked: (event) => events.push(event) }).connect('169.254.169.254', 80);
    expect(events).toEqual([
      {
        stage: 'host',
        target: '169.254.169.254',
        reason: 'address 169.254.169.254 is not public',
        address: '169.254.169.254',
        rule: undefined,
      },
    ]);
  });

  it('allow: an allowed literal origin connects, without the option it is refused', async () => {
    const allow = createAllowRules(BILLING);
    expect(blocked(await create({ allow }).connect('10.0.0.5', 8080))).toBe('connected');
    expect(blocked(await create({}).connect('10.0.0.5', 8080))).toBe('blocked:host');
  });

  it('allow: a name rule hands its own lookup to the connection', async () => {
    const resolve: ResolveAllAddresses = (_hostname, _options, callback) =>
      callback(null, [{ address: '10.20.0.7', family: 4 }]);
    const allow = createAllowRules([
      { origin: 'http://models.internal', addresses: ['10.20.0.7'] },
      { origin: 'https://models.internal:80', addresses: ['10.20.0.7'] },
    ]);
    const created = create({ allow, resolve });
    expect(blocked(await created.connect('models.internal', 80))).toBe('connected');
    expect(await lookupVia(created, 'models.internal')).toBeNull();
  });

  it('onAllowedByRule', async () => {
    const events: AllowedEvent[] = [];
    const allow = createAllowRules(BILLING);
    await create({ allow, onAllowedByRule: (event) => events.push(event) }).connect('10.0.0.5', 8080);
    expect(events.map((event) => [event.rule.slice(0, 7), event.address, event.port])).toEqual([
      ['billing', '10.0.0.5', 8080],
    ]);
  });

  it('resolve: a custom resolver in the guarded lookup', async () => {
    const names: string[] = [];
    const resolve: ResolveAllAddresses = (hostname, _options, callback) => {
      names.push(hostname);
      callback(null, [{ address: '10.0.0.7', family: 4 }]);
    };
    const created = create({ resolve });
    await created.connect('evil.example', 80);
    const error = await lookupVia(created, 'evil.example');
    expect({ names, address: (error as BlockedDestinationError | null)?.address }).toEqual({
      names: ['evil.example'],
      address: '10.0.0.7',
    });
  });

  it('lookupTimeoutMs: the guarded lookup ceiling', async () => {
    const silent: ResolveAllAddresses = () => undefined;
    const created = create({ resolve: silent, lookupTimeoutMs: 20 });
    await created.connect('slow.example', 80);
    expect((await lookupVia(created, 'slow.example'))?.code).toBe('ETIMEOUT');
    expect(() => create({ lookupTimeoutMs: 0 })).toThrow('lookupTimeoutMs');
  });

  it('resolver reaches the resolver choice (together with resolve it is an exception)', () => {
    expect(() => create({ resolver: 'system', resolve: () => undefined })).toThrow(
      'both resolve and resolver',
    );
    expect(() => create({ resolver: 'bind' as never })).toThrow('unknown resolver');
  });

  it('guard options do not go to the client options, and the client lookup is guarded', async () => {
    const created = create({
      extraBlockedSubnets: ['198.51.100.0/24'],
      onBlocked: () => undefined,
      allowedPorts: 'any',
      allow: createAllowRules([]),
      onAllowedByRule: () => undefined,
    });
    await created.connect('93.184.216.34', 80);
    const seen = created.options() as Record<string, unknown>;
    const client = created.clientOptions() as Record<string, unknown>;
    expect({
      leaked: GUARD_OPTION_KEYS.filter((key) => key in client),
      lookup: (seen.lookup as { name?: string } | undefined)?.name,
    }).toEqual({ leaked: [], lookup: 'guardedLookup' });
  });
});
