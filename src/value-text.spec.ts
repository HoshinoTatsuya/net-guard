import { createGuardedConnect, type UndiciConnector } from './guarded-connect';
import { createGuardedLookup } from './guarded-lookup';
import { nonPublicResolvedReason } from './non-public-resolved-reason';
import { nonPublicUrlReason } from './non-public-url-reason';
import { createSafeFetch } from './safe-fetch';
import { markedAsGuarded } from './testing/marked-as-guarded';
import type { FetchLike } from './types/fetch-like.type';
import { valueText } from './value-text';

const STRANGE = [
  ['without a prototype', (): unknown => Object.create(null)],
  [
    'with a throwing toString',
    (): unknown => ({
      toString: () => {
        throw new Error('toString');
      },
    }),
  ],
  [
    'with a throwing Symbol.toPrimitive',
    (): unknown => ({
      [Symbol.toPrimitive]: () => {
        throw new Error('toPrimitive');
      },
    }),
  ],
] as const;

describe('valueText: the text of a thrown value does not throw', () => {
  it('a value without a prototype gives the object tag', () => {
    expect(valueText(Object.create(null))).toBe('[object Object]');
  });

  it('a throwing toString gives message if it is a string', () => {
    const value = {
      message: 'original reason',
      toString: () => {
        throw new Error('toString');
      },
    };
    expect(valueText(value)).toBe('original reason');
  });

  it('a throwing Symbol.toPrimitive gives the object tag', () => {
    const value = {
      [Symbol.toPrimitive]: () => {
        throw new Error('toPrimitive');
      },
    };
    expect(valueText(value)).toBe('[object Object]');
  });

  it('a throwing message getter together with a throwing toString gives the fallback text', () => {
    const value = Object.create(null, {
      message: {
        get: () => {
          throw new Error('message');
        },
      },
    });
    expect(valueText(value)).toBe('[value without text]');
  });

  it('an ordinary error gives "Name: message"', () => {
    expect(valueText(new TypeError('bad argument'))).toBe('TypeError: bad argument');
  });

  it('a string and undefined behave like String()', () => {
    expect(valueText('text')).toBe('text');
    expect(valueText(undefined)).toBe('undefined');
  });
});

/** An underlying connector that connects "successfully": the guard must reject before it. */
const build = (): UndiciConnector => (_options, callback) => {
  callback(null, {});
  return {};
};

const connectWith = (
  connector: UndiciConnector,
  hostname: string,
  port: unknown,
): Promise<{ error: Error | null }> =>
  new Promise((resolve) => {
    connector({ hostname, protocol: 'https:', port: port as string }, (error) => resolve({ error }));
  });

/**
 * A "strange" value (thrown by a hook or a resolver, passed in the settings
 * or as the target) reaches the branch that builds the rejection text. The answer must
 * stay the same rejection with a text, not a TypeError instead of it.
 */
describe('a "strange" value in the rejection branch gives a clear rejection, not a TypeError', () => {
  it.each(STRANGE)(
    'the onBlocked hook threw a value %s: the rejection stands, a warning with a text',
    async (_label, make) => {
      const warnings: string[] = [];
      jest.spyOn(process, 'emitWarning').mockImplementation((message) => {
        warnings.push(String(message));
      });
      const connector = createGuardedConnect(build, {
        onBlocked: () => {
          throw make();
        },
      }) as unknown as UndiciConnector;
      const { error } = await connectWith(connector, '127.0.0.1', 443);
      expect((error as NodeJS.ErrnoException | null)?.code).toBe('ERR_NET_GUARD_BLOCKED_DESTINATION');
      expect(warnings).toEqual([
        'net-guard: the onBlocked hook threw an exception (the rejection stands): [object Object]',
      ]);
    },
  );

  it.each(STRANGE)(
    'the resolver rejected with a value %s: a "did not resolve" reason with a text',
    async (_label, make) => {
      await expect(nonPublicResolvedReason('svc.example', () => Promise.reject(make()))).resolves.toBe(
        'name "svc.example" did not resolve: [object Object]',
      );
    },
  );

  it.each(STRANGE)('a URL target that is a value %s is rejected as "does not parse"', (_label, make) => {
    expect(nonPublicUrlReason(make() as string)).toBe('URL "[object Object]" does not parse');
  });

  it('connection port: a number by valueOf outside the allowed ones, a throwing toString: a port rejection with a text', async () => {
    // Number() reads valueOf (8080 is outside the allowed ones), String() the throwing toString.
    const port = {
      valueOf: () => 8080,
      toString: () => {
        throw new Error('toString');
      },
    };
    const connector = createGuardedConnect(build, { allowedPorts: [443] }) as unknown as UndiciConnector;
    const { error } = await connectWith(connector, '93.184.216.34', port);
    expect(error?.message).toContain('port [object Object] is outside the allowed ones (443)');
  });

  describe('settings', () => {
    const fetchImpl: FetchLike = () => Promise.reject(new Error('must not be called'));
    const dispatcher = markedAsGuarded({});

    it.each(STRANGE)('allowedSchemes: value %s', (_label, make) => {
      expect(() => nonPublicUrlReason('https://a.example/', { allowedSchemes: [make() as string] })).toThrow(
        'allowedSchemes: "[object Object]" is not a URL scheme',
      );
    });

    it.each(STRANGE)('allowedPorts: value %s', (_label, make) => {
      expect(() => nonPublicUrlReason('https://a.example/', { allowedPorts: [make() as number] })).toThrow(
        'allowedPorts: port [object Object]: an integer from 1 to 65535 is expected',
      );
    });

    it.each(STRANGE)('maxRedirects: value %s', (_label, make) => {
      expect(() =>
        createSafeFetch({ fetch: fetchImpl, dispatcher, maxRedirects: make() as number } as never),
      ).toThrow('maxRedirects must be an integer from 0 to 100, got [object Object]');
    });

    it.each(STRANGE)('lookupTimeoutMs: value %s', (_label, make) => {
      expect(() => createGuardedLookup({ lookupTimeoutMs: make() as number })).toThrow(
        'lookupTimeoutMs must be an integer from 1 to 2147483647, got [object Object]',
      );
    });

    it.each(STRANGE)('resolver: value %s', (_label, make) => {
      expect(() => createGuardedLookup({ resolver: make() as never })).toThrow(
        'net-guard: unknown resolver "[object Object]"',
      );
    });

    it.each(STRANGE)('sensitiveHeaders: value %s', (_label, make) => {
      expect(() =>
        createSafeFetch({ fetch: fetchImpl, dispatcher, sensitiveHeaders: [make() as string] } as never),
      ).toThrow('createSafeFetch: sensitiveHeaders: "[object Object]" is not a header name');
    });
  });
});
