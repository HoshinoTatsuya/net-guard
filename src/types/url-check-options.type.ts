import type { AllowedPorts } from './allowed-ports.type';
import type { NetGuardPolicy } from './net-guard-policy.type';

/** URL check settings: the address policy plus target schemes and ports. */
export interface UrlCheckOptions extends NetGuardPolicy {
  /** Ports (default 80 and 443); `'any'` means the port is not checked. */
  readonly allowedPorts?: AllowedPorts;
  /** Schemes (default `http:` and `https:`); `'https'` and `'https:'` are equivalent. */
  readonly allowedSchemes?: readonly string[];
}
