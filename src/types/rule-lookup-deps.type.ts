import type { CompiledPolicy } from '../compile-policy';
import type { AllowedEvent } from './allowed-event.type';
import type { OnAllowedByRule } from './on-allowed-by-rule.type';
import type { OnBlocked } from './on-blocked.type';
import type { ResolveAllAddresses } from './resolve-all-addresses.type';

/** What a lookup bound to an allow rule takes from its guard. */
export interface RuleLookupDeps {
  readonly resolve: ResolveAllAddresses;
  readonly timeoutMs: number;
  readonly onBlocked: OnBlocked | undefined;
  readonly onAllowedByRule: OnAllowedByRule | undefined;
  /** NAT64 prefixes of the guard's policy: answers inside them are matched by the embedded IPv4. */
  readonly nat64: CompiledPolicy['nat64'];
  readonly via: AllowedEvent['via'];
}
