import { isIPv6, connect as netConnect, type Socket } from 'node:net';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { PROXY_TUNNEL } from './constants/proxy-tunnel.constant';
import { netGuardError } from './net-guard-error';

/**
 * A `CONNECT address:port` tunnel through an HTTP proxy. The target is an address LITERAL already
 * checked by the guard: the proxy does not resolve the name itself, and DNS rebinding between
 * the check and the connection is closed for the proxy. Credentials come from `user:pass@` in
 * the proxy address (`Proxy-Authorization: Basic`; a user or a password alone is enough). The
 * answer head is at most `PROXY_TUNNEL.maxResponseHeadBytes`, however it is split into chunks. A non-2xx answer, garbage instead of
 * HTTP, a reset or a timeout give `ERR_NET_GUARD_PROXY_TUNNEL_FAILED`. The callback fires once;
 * the third callback argument is `true` if the proxy ANSWERED with a refusal (non-2xx): the
 * proxy was reached, it did not work out with this target, so another address of the same target
 * is worth trying.
 *
 * The proxy response is read in paused mode (`'readable'` + `read()`), and the bytes past
 * the end of the header are returned to the socket buffer AFTER our own listeners are removed.
 * With `'data'` the return (`unshift`) inside the handler immediately delivered the same bytes
 * to the same handler: an endless loop that hung the process if the proxy (or
 * a target that speaks first) sent even one byte beyond the header. Paused mode
 * also does not lose those bytes if the caller subscribes later.
 */
export function openProxyTunnel(
  proxy: URL,
  address: string,
  port: number,
  timeoutMs: number,
  callback: (error: Error | null, socket: Socket | null, refusedByProxy?: boolean) => void,
): void {
  const authority = `${isIPv6(address) ? `[${address}]` : address}:${port}`;
  const socket = netConnect({
    host: proxy.hostname.replace(IP_ADDRESS_SYNTAX.brackets, '$1'),
    port: Number(proxy.port) || 80,
  });
  let settled = false;
  let head = Buffer.alloc(0);
  const finish = (error: Error | null, rest?: Buffer, refusedByProxy = false): void => {
    if (settled) {
      return;
    }
    settled = true;
    clearTimeout(timer);
    socket.removeListener('readable', onReadable);
    socket.removeListener('error', onError);
    socket.removeListener('close', onClose);
    if (error === null) {
      // Our own listeners are already removed: the returned bytes go to the caller, not to us.
      if (rest !== undefined && rest.length > 0) {
        socket.unshift(rest);
      }
      callback(null, socket);
      return;
    }
    socket.destroy();
    callback(error, null, refusedByProxy);
  };
  const failed = (message: string, cause?: unknown): Error =>
    netGuardError(
      NET_GUARD_ERROR_CODE.proxyTunnelFailed,
      `proxy ${proxy.host}: ${message} (CONNECT ${authority})`,
      cause,
    );
  const timer = setTimeout(() => finish(failed(`tunnel did not open within ${timeoutMs} ms`)), timeoutMs);
  const onReadable = (): void => {
    for (;;) {
      const chunk = socket.read() as Buffer | null;
      if (settled || chunk === null) {
        return;
      }
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end < 0) {
        if (head.length > PROXY_TUNNEL.maxResponseHeadBytes) {
          finish(failed('response without an end of header: not an HTTP proxy'));
        }
        continue;
      }
      // The ceiling holds for the head itself, also when it arrives in one chunk together with its
      // end (the check above sees only a head that has not ended yet). Bytes after the end are the
      // target's and do not count.
      if (end + 4 > PROXY_TUNNEL.maxResponseHeadBytes) {
        finish(
          failed(
            `response header longer than ${PROXY_TUNNEL.maxResponseHeadBytes} bytes: not an HTTP proxy answer`,
          ),
        );
        return;
      }
      const status = /^HTTP\/1\.[01] (\d{3})/.exec(head.subarray(0, end).toString('latin1'))?.[1];
      if (status === undefined || !status.startsWith('2')) {
        finish(
          failed(status === undefined ? 'response is not HTTP' : `tunnel refused, response ${status}`),
          undefined,
          status !== undefined,
        );
        return;
      }
      finish(null, head.subarray(end + 4));
      return;
    }
  };
  const onError = (error: Error): void => finish(failed('connection error', error));
  const onClose = (): void => finish(failed('connection closed before the response'));
  socket.on('readable', onReadable);
  socket.on('error', onError);
  socket.on('close', onClose);
  socket.once('connect', () => {
    // Either part is enough, as in curl and Node's own proxy support: `http://:token@proxy` (the
    // token in the password) used to send no Proxy-Authorization at all. undici's ProxyAgent sends
    // it only when both parts are set.
    const credentials =
      proxy.username === '' && proxy.password === ''
        ? ''
        : `Proxy-Authorization: Basic ${Buffer.from(
            `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
          ).toString('base64')}\r\n`;
    socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${credentials}\r\n`);
  });
}
