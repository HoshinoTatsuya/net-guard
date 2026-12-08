import { buildConnector, Agent as UndiciAgent } from 'undici';

import { BlockedDestinationError } from './blocked-destination.error';
import { createGuardedDispatcher } from './guarded-dispatcher';
import { createGuardedLookup } from './guarded-lookup';
import { netGuardStats } from './net-guard-stats';
import type { BlockedEvent } from './types/blocked-event.type';

/** Ready-made client hookups: the undici dispatcher is guarded (axios and got: guarded-axios.spec.ts, guarded-got.spec.ts). */
describe('createGuardedDispatcher', () => {
  it('undici Agent with a guarded connector; agent.connect is an exception', async () => {
    const dispatcher = createGuardedDispatcher({ Agent: UndiciAgent, buildConnector } as never, {
      agent: { keepAliveTimeout: 1_000 },
    }) as UndiciAgent;
    try {
      const failure = await dispatcher
        .request({ origin: 'http://169.254.169.254', path: '/', method: 'GET' })
        .catch((e: unknown) => e);
      expect(failure).toBeInstanceOf(BlockedDestinationError);
    } finally {
      await dispatcher.close();
    }
    expect(() =>
      createGuardedDispatcher({ Agent: UndiciAgent, buildConnector } as never, { agent: { connect: {} } }),
    ).toThrow('agent.connect');
  });

  it('socketPath in connect is an exception: a unix socket bypasses the host check', () => {
    expect(() =>
      createGuardedDispatcher({ Agent: UndiciAgent, buildConnector } as never, {
        connect: { socketPath: '/var/run/x.sock' },
      }),
    ).toThrow('connect.socketPath');
  });
});

describe('audit: onBlocked and counters', () => {
  it('every rejection is an event and a step counter; a hook exception is a warning, the rejection stands', async () => {
    const before = netGuardStats().blocked;
    const events: BlockedEvent[] = [];
    const emitWarning = jest.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    const ok = createGuardedLookup({
      onBlocked: (event) => events.push(event),
      resolve: (_h, _o, callback) => callback(null, [{ address: '10.0.0.9', family: 4 }]),
    });
    const throwing = createGuardedLookup({
      onBlocked: () => {
        throw new Error('hook is broken');
      },
    });
    const errors = await Promise.all(
      [
        [ok, 'evil.example'],
        [ok, 'localhost'],
        [throwing, 'metadata.google.internal'],
      ].map(
        ([lookup, host]) =>
          new Promise<NodeJS.ErrnoException | null>((done) =>
            (lookup as ReturnType<typeof createGuardedLookup>)(host as string, {}, (error) => done(error)),
          ),
      ),
    );
    await new Promise((done) => setImmediate(done));
    const warnings = emitWarning.mock.calls.map(([message]) => String(message));
    emitWarning.mockRestore();
    const after = netGuardStats().blocked;
    expect({
      errors: errors.map((error) => error?.code),
      events: events.map(({ stage, target, address }) => `${stage}:${target}:${address}`),
      warnings: warnings.filter((message) => message.includes('hook is broken')).length,
      address: (after.address ?? 0) - (before.address ?? 0),
      host: (after.host ?? 0) - (before.host ?? 0),
    }).toEqual({
      errors: Array(3).fill('ERR_NET_GUARD_BLOCKED_DESTINATION'),
      events: ['address:evil.example:10.0.0.9', 'host:localhost:undefined'],
      warnings: 1,
      address: 1,
      host: 2,
    });
  });
});
