import type { BlockedDestinationError } from '../blocked-destination.error';
import type { GuardedLookupFunction } from '../guarded-lookup';

/**
 * The guard's answer for one connection, before any socket: a refusal (already recorded), or the
 * lookup the socket must connect with: the policy lookup, or the lookup bound to the allow rule that
 * named the origin (`rule` is its label).
 */
export type Admission =
  | { readonly error: BlockedDestinationError }
  | {
      readonly error: null;
      readonly lookup: GuardedLookupFunction;
      readonly rule: string | null;
    };
