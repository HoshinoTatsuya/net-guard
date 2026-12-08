import { canonicalizeHost } from './canonicalize-host';
import { HOST_PORT_MODE } from './constants/host-port-mode.constant';

/**
 * The host as allow rules compare it: a name (lower case, punycode, no trailing dot) or an address
 * literal as WHATWG URL writes it (`127.0.0.1`, `[::1]`). Garbage, a zone or a port inside the host
 * give null: such a host never matches a rule. No policy is applied.
 */
export function canonicalTarget(
  host: string,
): { readonly kind: 'name' | 'literal'; readonly text: string } | null {
  const canonical = canonicalizeHost(host, HOST_PORT_MODE.forbid);
  if (canonical.kind === 'name') {
    return { kind: 'name', text: canonical.name };
  }
  if (canonical.kind === 'literal') {
    return { kind: 'literal', text: canonical.hostname };
  }
  return null;
}
