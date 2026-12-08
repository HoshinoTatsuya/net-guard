import { canonicalizeHost } from './canonicalize-host';
import { ALLOW_RULE_LIMITS } from './constants/allow-rule-limits.constant';
import { DEFAULT_PORT } from './constants/default-port.constant';
import { HOST_PORT_MODE } from './constants/host-port-mode.constant';
import { IPV6_EMBEDDED_IPV4 } from './constants/ipv6-embedded-ipv4.constant';
import { inSubnet } from './in-subnet';
import { parseIpv6 } from './parse-ipv6';
import { splitHost } from './split-host';
import { valueText } from './value-text';

/**
 * The origin of an allow rule -> scheme, canonical host and port. Throws (the caller adds which
 * rule) on anything a rule must not carry: another scheme, userinfo, a path other than `/`, a query,
 * a fragment, `*`, a zone, and on an address literal that is not written canonically: a rule must
 * read as what it admits (`0x7f.1` is a construction error; write `127.0.0.1`).
 */
export function parseAllowOrigin(origin: unknown): {
  readonly scheme: 'http:' | 'https:';
  readonly host: string;
  readonly port: number;
  readonly literal: string | null;
} {
  if (typeof origin !== 'string') {
    throw new Error(`origin ${valueText(origin)} is not a string`);
  }
  const parsed = ALLOW_RULE_LIMITS.origin.exec(origin);
  if (parsed === null) {
    throw new Error(`origin "${origin}" is not scheme://host[:port]`);
  }
  const [, schemeText = '', authority = '', rest = ''] = parsed;
  const scheme = `${schemeText.toLowerCase()}:`;
  if (scheme !== 'http:' && scheme !== 'https:') {
    throw new Error(`origin "${origin}": scheme ${scheme} is not http: or https:`);
  }
  if (rest !== '' && rest !== '/') {
    throw new Error(`origin "${origin}": a path, query or fragment is not part of an origin`);
  }
  if (authority.includes('@')) {
    throw new Error(`origin "${origin}": userinfo is not part of an origin`);
  }
  if (authority.includes('*')) {
    throw new Error(`origin "${origin}": wildcards are not supported, name the host exactly`);
  }
  const parts = splitHost(authority);
  if (parts === null) {
    throw new Error(`origin "${origin}": the host or port does not parse`);
  }
  if (parts.zone !== null) {
    throw new Error(`origin "${origin}": an IPv6 zone never matches a request`);
  }
  try {
    new URL(origin);
  } catch {
    throw new Error(`origin "${origin}" does not parse as a URL`);
  }
  const written = parts.bracketed ? `[${parts.host}]` : parts.host;
  const canonical = canonicalizeHost(written, HOST_PORT_MODE.forbid);
  const port =
    parts.port === null ? (scheme === 'https:' ? DEFAULT_PORT.https : DEFAULT_PORT.http) : Number(parts.port);
  if (canonical.kind === 'name') {
    return { scheme, host: canonical.name, port, literal: null };
  }
  if (canonical.kind !== 'literal') {
    throw new Error(`origin "${origin}": the host does not parse`);
  }
  const v6 = canonical.hostname.startsWith('[') ? parseIpv6(canonical.address) : null;
  if (v6 !== null && [IPV6_EMBEDDED_IPV4.mapped, IPV6_EMBEDDED_IPV4.nat64].some((p) => inSubnet(v6, p))) {
    throw new Error(`origin "${origin}": an IPv6 form of IPv4 (mapped or NAT64); write the IPv4`);
  }
  if (written.toLowerCase() !== canonical.hostname) {
    throw new Error(`origin "${origin}": write the address literal canonically, as ${canonical.hostname}`);
  }
  return { scheme, host: canonical.hostname, port, literal: canonical.address };
}
