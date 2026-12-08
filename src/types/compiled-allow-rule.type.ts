import type { AllowedRange } from './allowed-range.type';

/** An allow rule after validation: the canonical origin and the parsed addresses. */
export interface CompiledAllowRule {
  /** The position in the list given to `createAllowRules`. */
  readonly index: number;
  readonly label: string;
  readonly scheme: 'http:' | 'https:';
  /** Canonical host: a name (lower case, punycode, no trailing dot) or a literal (`[::1]`, `127.0.0.1`). */
  readonly host: string;
  readonly port: number;
  /** `scheme//host:port`: the map key requests are matched by. */
  readonly key: string;
  /** The address of a literal origin, without brackets; null for a name. */
  readonly literal: string | null;
  /** The addresses every DNS answer of a name must lie in; a literal origin has its own /32 or /128. */
  readonly ranges: readonly AllowedRange[];
}
