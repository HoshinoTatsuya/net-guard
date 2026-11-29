import { BLOCK_STAGE } from './constants/block-stage.constant';
import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import type { BlockStage } from './types/block-stage.type';

/**
 * Guard rejection: the connection was not established. Compatible with
 * `NodeJS.ErrnoException`: the socket and the HTTP client emit it in `'error'` as is.
 */
export class BlockedDestinationError extends Error {
  readonly code = NET_GUARD_ERROR_CODE.blockedDestination;
  /** The name that was asked to be resolved (or an address literal, or a unix socket path). */
  readonly hostname: string;
  /** The reason: the same wording as `nonPublicHostReason`. */
  readonly reason: string;
  /** The non-public address from the DNS answer, if the rejection is by address. */
  readonly address: string | undefined;
  /** Rejection step. */
  readonly stage: BlockStage;

  constructor(hostname: string, reason: string, address?: string, stage: BlockStage = BLOCK_STAGE.host) {
    super(`connection to "${hostname}" is blocked: ${reason}`);
    this.name = 'BlockedDestinationError';
    this.hostname = hostname;
    this.reason = reason;
    this.address = address;
    this.stage = stage;
  }
}
