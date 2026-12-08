import { type AddressInfo, createServer, type Server, type Socket } from 'node:net';

import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { PROXY_TUNNEL } from './constants/proxy-tunnel.constant';
import { createGuardedProxyAgents } from './guarded-proxy-agents';
import { openProxyTunnel } from './open-proxy-tunnel';

/**
 * The CONNECT request and the proxy answer, against a fake proxy on loopback that records the
 * request head and answers as told: the header ceiling holds when the whole head arrives in ONE
 * chunk, credentials with an empty user name are sent, and an invalid port never becomes
 * `CONNECT address:80`.
 */
describe('proxy tunnel: the answer head ceiling, credentials, the port', () => {
  let proxy: Server;
  let port = 0;
  let heads: string[] = [];
  let answer = 'HTTP/1.1 200 Connection Established\r\n\r\n';
  const sockets = new Set<Socket>();

  beforeAll(async () => {
    proxy = createServer((client) => {
      sockets.add(client);
      client.on('close', () => sockets.delete(client));
      client.on('error', () => undefined);
      let head = '';
      const onData = (chunk: Buffer): void => {
        head += chunk.toString('latin1');
        if (!head.includes('\r\n\r\n')) {
          return;
        }
        client.removeListener('data', onData);
        heads.push(head);
        // One write: the whole answer head, end of header included.
        client.write(answer);
      };
      client.on('data', onData);
    });
    await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done));
    port = (proxy.address() as AddressInfo).port;
  });

  afterEach(() => {
    heads = [];
    answer = 'HTTP/1.1 200 Connection Established\r\n\r\n';
    for (const socket of sockets) {
      socket.destroy();
    }
  });

  afterAll(async () => {
    await new Promise<void>((done) => proxy.close(() => done()));
  });

  const open = (proxyUrl: string) =>
    new Promise<{ error: Error | null; socket: Socket | null }>((done) => {
      openProxyTunnel(new URL(proxyUrl), '93.184.216.34', 443, 5_000, (error, socket) => {
        socket?.destroy();
        done({ error, socket });
      });
    });

  // One byte over the ceiling, the end of header last: whatever the chunks (macOS loopback splits at
  // its 16 KB MTU), no prefix without the end is over the ceiling, so only the check of the ended head
  // can refuse it.
  it(`a head of ${PROXY_TUNNEL.maxResponseHeadBytes} + 1 bytes ending with its end of header is refused`, async () => {
    const start = 'HTTP/1.1 200 Connection Established\r\nX-Pad: ';
    answer = `${start}${'a'.repeat(PROXY_TUNNEL.maxResponseHeadBytes - start.length - 3)}\r\n\r\n`;
    expect(answer.length).toBe(PROXY_TUNNEL.maxResponseHeadBytes + 1);
    const { error } = await open(`http://127.0.0.1:${port}`);
    expect(error).toEqual(expect.objectContaining({ code: NET_GUARD_ERROR_CODE.proxyTunnelFailed }));
    expect(error?.message).toContain('longer than');
  });

  it('a head just under the ceiling opens the tunnel', async () => {
    const start = 'HTTP/1.1 200 Connection Established\r\nX-Pad: ';
    answer = `${start}${'a'.repeat(PROXY_TUNNEL.maxResponseHeadBytes - start.length - 4)}\r\n\r\n`;
    expect(answer.length).toBe(PROXY_TUNNEL.maxResponseHeadBytes);
    const { error } = await open(`http://127.0.0.1:${port}`);
    expect(error).toBeNull();
  });

  it.each([
    ['an empty user with a password', 'http://:s3cret@127.0.0.1', ':s3cret'],
    ['a user with a password', 'http://alice:s3cret@127.0.0.1', 'alice:s3cret'],
    ['a user without a password', 'http://alice@127.0.0.1', 'alice:'],
    ['percent-encoded parts', 'http://a%40b:p%3Aw@127.0.0.1', 'a@b:p:w'],
  ])('%s (%s): Proxy-Authorization carries "%s"', async (_name, base, credentials) => {
    const { error } = await open(`${base}:${port}`);
    expect(error).toBeNull();
    expect(heads[0]).toContain(
      `Proxy-Authorization: Basic ${Buffer.from(credentials).toString('base64')}\r\n`,
    );
  });

  it('no credentials: no Proxy-Authorization', async () => {
    await open(`http://127.0.0.1:${port}`);
    expect(heads[0]).not.toContain('Proxy-Authorization');
  });

  it('createConnection with port 0 and allowedPorts any: refused, no CONNECT to :80', async () => {
    const agents = createGuardedProxyAgents({ proxy: `http://127.0.0.1:${port}`, allowedPorts: 'any' });
    const error = await new Promise<unknown>((done) => {
      agents.http.createConnection({ host: '93.184.216.34', port: 0 }, (failure: Error | null, socket) => {
        socket?.destroy();
        done(failure);
      });
    });
    expect(error).toEqual(expect.objectContaining({ stage: 'port' }));
    expect(heads).toEqual([]);
  });
});
