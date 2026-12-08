import * as undici from 'undici';
import { createConnectionGuard } from './connection-guard';
import { BLOCK_STAGE } from './constants/block-stage.constant';
import { createGuardedConnect } from './guarded-connect';
import { createGuardedHttp2Connect } from './guarded-http2-connect';
import type { ResolveAllAddresses } from './types/resolve-all-addresses.type';
import type { UndiciConnector } from './types/undici-connector.type';

/** A resolver that never answers: nothing in this file may reach the network. */
const silent: ResolveAllAddresses = () => () => undefined;
/** A resolver that fails at once: an admitted target fails fast with ENOTFOUND, not with the guard's stage. */
const failing: ResolveAllAddresses = (_hostname, _options, callback) => {
  setImmediate(() => callback(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }), []));
};

/**
 * The connection guard decides the scheme and the port it is asked about, not only the host: a
 * scheme other than `http:`/`https:` (http2 takes any URL) and a port outside 1–65535 (0 becomes
 * the default port in the connectors) are refused, also with `allowedPorts: 'any'`.
 */
describe('ConnectionGuard.admit: scheme and port', () => {
  const guard = createConnectionGuard({ allowedPorts: 'any', resolve: silent }, 'agent', 'spec');
  const stageOf = (scheme: string, port: string | number | undefined, defaultPort = 80) => {
    const admission = guard.admit(scheme, 'example.com', port, defaultPort);
    return admission.error === null ? null : admission.error.stage;
  };

  it.each(['ws:', 'wss:', 'ftp:', 'gopher:', 'file:'])('scheme %s is refused (stage scheme)', (scheme) => {
    expect(stageOf(scheme, '')).toBe(BLOCK_STAGE.scheme);
  });

  it.each([0, '0', '65536', 'abc', '1.5', -1])(
    'port %p is refused with allowedPorts any (stage port)',
    (port) => {
      expect(stageOf('http:', port)).toBe(BLOCK_STAGE.port);
    },
  );

  it.each([
    ['', 80, 80],
    [undefined, 443, 443],
    ['8080', 80, 8080],
    [65535, 80, 65535],
    [1, 443, 1],
  ])('port %p (default %p) is admitted as %p', (port, defaultPort, expected) => {
    const admission = guard.admit('http:', 'example.com', port, defaultPort);
    expect(admission.error).toBeNull();
    expect((admission as { port?: number }).port).toBe(expected);
  });
});

describe('the clients: an invalid port or scheme never becomes the default one', () => {
  it.each(['ftp://example.com/', 'ws://example.com/', 'wss://example.com/', 'gopher://example.com:70/'])(
    'http2 %s throws before any socket',
    (authority) => {
      const connect = createGuardedHttp2Connect({ allowedPorts: 'any', resolve: silent });
      let session: { destroy(): void } | undefined;
      try {
        expect(() => {
          session = connect(authority);
        }).toThrow(expect.objectContaining({ stage: BLOCK_STAGE.scheme }));
      } finally {
        session?.destroy();
      }
    },
  );

  it('http2 https://example.com:0 throws (it used to connect to 443)', () => {
    const connect = createGuardedHttp2Connect({ allowedPorts: 'any', resolve: silent });
    let session: { destroy(): void } | undefined;
    try {
      expect(() => {
        session = connect('https://example.com:0');
      }).toThrow(expect.objectContaining({ stage: BLOCK_STAGE.port }));
    } finally {
      session?.destroy();
    }
  });

  it('the undici connector refuses port 0 (undici would connect to the default port)', async () => {
    const connector = createGuardedConnect(undici.buildConnector, {
      allowedPorts: 'any',
      resolve: failing,
    }) as unknown as UndiciConnector;
    const error = await new Promise<unknown>((done) => {
      connector(
        { hostname: 'example.com', host: 'example.com', protocol: 'http:', port: '0' } as never,
        (failure) => done(failure),
      );
    });
    expect(error).toEqual(expect.objectContaining({ stage: BLOCK_STAGE.port }));
  });
});
