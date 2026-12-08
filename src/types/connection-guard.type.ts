import type { BlockedDestinationError } from '../blocked-destination.error';
import type { GuardedLookupFunction } from '../guarded-lookup';
import type { Admission } from './admission.type';

/** Check of a connection target, shared by the agents, the undici connector, http2 and the proxy. */
export interface ConnectionGuard {
  /**
   * Every lookup an admission can return, for a client that binds its lookup when it is built
   * (undici `buildConnector`): `guarded` for traffic no rule names, one per allow rule. A connection
   * still takes its lookup from `admit()`.
   */
  readonly lookups: {
    readonly guarded: GuardedLookupFunction;
    readonly rules: readonly GuardedLookupFunction[];
  };
  /**
   * The decision for one connection, before the socket: `scheme` is `http:` (plain TCP) or `https:`
   * (TLS), an empty port means `defaultPort`. An allow rule naming exactly this origin admits it with
   * its own lookup; otherwise the host form, the literal and the port are checked by the policy.
   * A refusal is already recorded: the counter and the `onBlocked` hook.
   */
  admit(
    scheme: string,
    host: string,
    port: number | string | null | undefined,
    defaultPort: number,
  ): Admission;
  /** Rejection of a connection through a unix socket: the host is not looked at at all. */
  refuseSocketPath(path: string): BlockedDestinationError;
}
