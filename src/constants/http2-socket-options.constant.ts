/**
 * http2 session options that connect without a host: a unix socket path (`path`, and `socketPath` as
 * the agents spell it) or an already open socket. `createGuardedHttp2Connect` refuses them.
 */
export const HTTP2_SOCKET_OPTIONS = Object.freeze(['path', 'socketPath', 'socket'] as const);
