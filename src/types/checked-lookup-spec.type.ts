import type { LookupAddress } from 'node:dns';

import type { BlockedDestinationError } from '../blocked-destination.error';
import type { OnBlocked } from './on-blocked.type';
import type { ResolveAllAddresses } from './resolve-all-addresses.type';

/**
 * What a checked `lookup` decides; the mechanics (the `dns.lookup` shape, the timeout, one callback)
 * are shared by the policy lookup and the lookup bound to an allow rule.
 */
export interface CheckedLookupSpec {
  readonly resolve: ResolveAllAddresses;
  readonly timeoutMs: number;
  readonly onBlocked: OnBlocked | undefined;
  /** Before DNS: a refusal, the address of a literal (no DNS), or the name to ask the resolver. */
  readonly before: (
    hostname: string,
  ) =>
    | { readonly refuse: BlockedDestinationError }
    | { readonly address: string }
    | { readonly name: string };
  /** The resolver's answer (possibly empty): a refusal, or null to connect to it. */
  readonly judge: (
    hostname: string,
    name: string,
    addresses: readonly LookupAddress[],
  ) => BlockedDestinationError | null;
  /** Called once with an admitted DNS answer, before the callback. */
  readonly admitted?: (addresses: readonly LookupAddress[]) => void;
}
