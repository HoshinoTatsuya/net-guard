import { deepFreeze } from '../deep-freeze';

/** Package error codes (`error.code`), for comparison on the consumer side. */
export const NET_GUARD_ERROR_CODE = {
  /** Guard rejection: name form, non-public address from DNS, empty answer, port, scheme, socketPath. */
  blockedDestination: 'ERR_NET_GUARD_BLOCKED_DESTINATION',
  /**
   * The system resolver (`getaddrinfo`) is busy: there are already as many concurrent lookups
   * as the package gives them from the libuv thread pool, AND either the queue of slot waiters is
   * full (immediately) or the lookup waited in that queue until its timeout and never started.
   */
  systemLookupBusy: 'ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY',
  /** Safe fetch: the response body is longer than the `maxResponseBytes` ceiling. */
  responseTooLarge: 'ERR_NET_GUARD_RESPONSE_TOO_LARGE',
  /** Safe fetch: the redirect chain is longer than `maxRedirects`. */
  tooManyRedirects: 'ERR_NET_GUARD_TOO_MANY_REDIRECTS',
  /** Safe fetch: the request with redirects and body did not fit into `timeoutMs`. */
  fetchTimeout: 'ERR_NET_GUARD_FETCH_TIMEOUT',
  /** The proxy did not open a tunnel (`CONNECT` answered non-2xx) or answered off-protocol. */
  proxyTunnelFailed: 'ERR_NET_GUARD_PROXY_TUNNEL_FAILED',
  /**
   * `createGuardedAxios` / `createGuardedGot`: a request (or an interceptor, a hook, a transform) set an
   * option with which the client would connect around the guarded agents; refused before connecting.
   */
  clientOption: 'ERR_NET_GUARD_CLIENT_OPTION',
  /**
   * `installProcessGuard`: after wiring the guard into the process, a client still connected without it
   * (its probe request was not refused by the guard); everything was put back and nothing stays installed.
   */
  processGuardUnverified: 'ERR_NET_GUARD_PROCESS_GUARD_UNVERIFIED',
} as const;

deepFreeze(NET_GUARD_ERROR_CODE);
