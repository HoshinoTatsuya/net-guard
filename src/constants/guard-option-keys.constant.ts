import type { ConnectionGuardOptions } from '../connection-guard-options';

/**
 * Guard keys in the client settings. Each one MUST reach the guard: a key
 * lost on the way silently turns off the consumer's policy (own subnets,
 * zones, timeout) in the agent, and the request goes out with the built-in policy.
 */
export const GUARD_OPTION_KEYS = [
  'extraBlockedSubnets',
  'extraBlockedNameSuffixes',
  'extraNat64Prefixes',
  'resolve',
  'resolver',
  'lookupTimeoutMs',
  'onBlocked',
  'allowedPorts',
  'allow',
  'onAllowedByRule',
] as const satisfies ReadonlyArray<keyof ConnectionGuardOptions>;
