import type { LookupAddress } from 'node:dns';
import { isIP, type Socket } from 'node:net';

import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import type { GuardedLookupFunction } from './guarded-lookup';
import { openProxyTunnel } from './open-proxy-tunnel';

/**
 * Connection to the target through a proxy: the name is resolved by the GUARDED lookup (all
 * addresses checked), the proxy receives `CONNECT` to the checked literal: it does not
 * resolve the name itself, and nothing can swap the DNS answer between the check and the connection.
 * The caller admits the host and the port before (`guard.admit`) and passes the admission's lookup:
 * the policy one, or the one bound to the allow rule that named the tunnel target.
 *
 * Addresses are tried in the order of the DNS answer: if the proxy REFUSED a tunnel to an address
 * (502 on IPv6 the proxy does not have, 403 by its policy), the next address
 * of the same checked set is tried. If the proxy is unreachable or silent, the rejection is immediate:
 * the target address is not the problem, and iterating would only multiply the wait.
 */
export function connectViaProxy(
  lookup: GuardedLookupFunction,
  proxy: URL,
  host: string,
  port: number,
  timeoutMs: number,
  callback: (error: Error | null, socket: Socket | null) => void,
): void {
  const literal = host.replace(IP_ADDRESS_SYNTAX.brackets, '$1');
  if (isIP(literal) !== 0) {
    openProxyTunnel(proxy, literal, port, timeoutMs, callback);
    return;
  }
  lookup(host, { all: true }, (error, addresses) => {
    const candidates = (addresses ?? []) as LookupAddress[];
    if (error !== null || candidates.length === 0) {
      callback(error ?? new Error(`name "${host}" did not resolve`), null);
      return;
    }
    const attempt = (index: number): void => {
      const candidate = candidates[index] as LookupAddress;
      openProxyTunnel(proxy, candidate.address, port, timeoutMs, (tunnelError, socket, refusedByProxy) => {
        if (tunnelError !== null && refusedByProxy === true && index + 1 < candidates.length) {
          attempt(index + 1);
          return;
        }
        callback(tunnelError, socket);
      });
    };
    attempt(0);
  });
}
