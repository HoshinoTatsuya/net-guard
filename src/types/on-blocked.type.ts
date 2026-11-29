import type { BlockedEvent } from './blocked-event.type';

/**
 * Audit hook: called on EVERY guard rejection, before the request error. An exception
 * in the hook does not cancel the rejection and does not crash the request: it becomes a
 * process warning (`process.emitWarning`).
 */
export type OnBlocked = (event: BlockedEvent) => void;
