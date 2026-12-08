import type { BlockStage } from './block-stage.type';

/** Audit event: the guard refused a connection or a request (`onBlocked`). */
export interface BlockedEvent {
  /** Rejection step. */
  readonly stage: BlockStage;
  /** The target as requested: a name, an address literal or a unix socket path. */
  readonly target: string;
  /** The reason: the same wording as `nonPublicHostReason` / `BlockedDestinationError.reason`. */
  readonly reason: string;
  /** The non-public address from the DNS answer, if the rejection is by address. */
  readonly address: string | undefined;
  /** The allow rule involved (`BlockedDestinationError.rule`): `rule-address`, or a near miss. */
  readonly rule: string | undefined;
}
