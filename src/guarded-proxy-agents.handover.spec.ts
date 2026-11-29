import { get } from 'node:http';
import { PassThrough } from 'node:stream';

import { createGuardedProxyAgents } from './guarded-proxy-agents';

/**
 * The window between handing the tunnel socket to the agent and the request subscribing to its 'error'.
 * A reset read in the same tick as the proxy response fires through
 * nextTick. Previously the socket was also handed to the agent through nextTick, and the http client
 * subscribes one more nextTick later: the error went nowhere and crashed
 * the process (uncaughtException). The tunnel is replaced: a socket stream that
 * resets right after the handover gives exactly this ordering, without a network race.
 *
 * Measured: on Node 24.11.0 the http client subscribes to 'error' in onSocketNT
 * (nextTick), and the previous handover crashed the process; since 24.22 the client subscribes
 * synchronously in onSocket, and the window is closed by it. That is why the second test models
 * a consumer that subscribes through nextTick, regardless of the Node version.
 */
jest.mock('./connect-via-proxy', () => ({
  connectViaProxy: (
    _guard: unknown,
    _proxy: unknown,
    _host: string,
    _port: number,
    _timeout: number,
    callback: (error: Error | null, socket: PassThrough | null) => void,
  ) => {
    setImmediate(() => {
      const socket = new PassThrough();
      callback(null, socket);
      // A reset already read from the network: 'error' will fire through nextTick.
      socket.destroy(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }));
    });
  },
}));

describe('createGuardedProxyAgents: handing over the tunnel socket', () => {
  it('a reset right after the handover is a request error, not an uncaughtException', async () => {
    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown): void => {
      uncaught.push(error);
    };
    // Our own listener first: without it jest would take the crash for a test failure without a result.
    process.prependListener('uncaughtException', onUncaught);
    try {
      const agents = createGuardedProxyAgents({ proxy: 'http://127.0.0.1:3128', allowedPorts: 'any' });
      const result = await new Promise<string>((done) => {
        get('http://93.184.216.34/', { agent: agents.http }, (response) =>
          done(`response ${response.statusCode}`),
        ).on('error', (error: NodeJS.ErrnoException) => done(`request error ${error.code}`));
      });
      await new Promise((done) => setImmediate(done));
      expect({ result, uncaught: uncaught.map((error) => (error as NodeJS.ErrnoException).code) }).toEqual({
        result: 'request error ECONNRESET',
        uncaught: [],
      });
    } finally {
      process.removeListener('uncaughtException', onUncaught);
    }
  });

  it('a consumer subscribing to error through nextTick (the Node http client before 24.22) receives the reset', async () => {
    const agents = createGuardedProxyAgents({ proxy: 'http://127.0.0.1:3128', allowedPorts: 'any' });
    const outcome = await new Promise<string>((done) => {
      // That is how ClientRequest subscribed before 24.22: onSocket -> nextTick(onSocketNT) -> socket.on('error').
      agents.http.createConnection({ host: '93.184.216.34', port: 80 } as never, (error, socket) => {
        if (error !== null) {
          done(`callback error ${String(error)}`);
          return;
        }
        process.nextTick(() =>
          socket.on('error', (late: NodeJS.ErrnoException) => done(`socket error ${late.code}`)),
        );
      });
    }).catch((error: unknown) => `exception ${String(error)}`);
    expect(outcome).toBe('socket error ECONNRESET');
  });
});
