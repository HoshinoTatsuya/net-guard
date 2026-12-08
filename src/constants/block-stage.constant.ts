import { deepFreeze } from '../deep-freeze';

/** The step at which the guard refused: the `stage` field of the `onBlocked` event and of the `netGuardStats()` counters. */
export const BLOCK_STAGE = {
  /** Host form: a literal of a non-public address, an internal zone, a dotless name, garbage. */
  host: 'host',
  /** The name resolved to at least one non-public address. */
  address: 'address',
  /** The name did not resolve to any address. */
  emptyAnswer: 'empty-answer',
  /** The target port is outside the allowed ones (`allowedPorts`). */
  port: 'port',
  /** The URL scheme is outside the allowed ones (`allowedSchemes`). */
  scheme: 'scheme',
  /** The URL carries credentials (`user:password@`): the URL checks refuse them. */
  userinfo: 'userinfo',
  /** A connection through a unix socket (`socketPath`). */
  socketPath: 'socket-path',
  /** An allow rule named the origin, and the DNS answer has an address outside the rule's addresses. */
  ruleAddress: 'rule-address',
} as const;

deepFreeze(BLOCK_STAGE);
