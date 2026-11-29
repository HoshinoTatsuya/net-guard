import type { BlockedDestinationError } from '../blocked-destination.error';
import type { GuardedLookupFunction } from '../guarded-lookup';

/** Check of a connection target, shared by the agents, the undici connector, http2 and the proxy. */
export interface ConnectionGuard {
  /** Guarded lookup: the name is checked by the DNS answer the connection will use. */
  readonly lookup: GuardedLookupFunction;
  /**
   * Target rejection (host form, literal, port) or null. The rejection is already recorded: the counter
   * and the `onBlocked` hook. An empty port means the default port of the protocol.
   */
  refuse(
    host: string,
    port: number | string | null | undefined,
    defaultPort: number,
  ): BlockedDestinationError | null;
  /** Rejection of a connection through a unix socket: the host is not looked at at all. */
  refuseSocketPath(path: string): BlockedDestinationError;
}
