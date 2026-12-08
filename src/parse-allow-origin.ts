import { domainToUnicode } from 'node:url';

import { canonicalizeHost } from './canonicalize-host';
import { ALLOW_RULE_LIMITS } from './constants/allow-rule-limits.constant';
import { DEFAULT_PORT } from './constants/default-port.constant';
import { HOST_PORT_MODE } from './constants/host-port-mode.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import { parseAllowedRange } from './parse-allowed-range';
import { splitHost } from './split-host';
import type { AllowedRange } from './types/allowed-range.type';
import { valueText } from './value-text';

/**
 * The origin of an allow rule -> scheme, canonical host and port (and, for an address literal, its
 * range). Throws (the caller adds which rule) on anything a rule must not carry: another scheme,
 * userinfo, a path other than `/`, a query, a fragment, `*`, a zone, whitespace, control characters,
 * percent-encoding, an empty name (`http://.`), and on a host that is not written as what it admits:
 * an address literal must be canonical (`0x7f.1` is a construction error; write `127.0.0.1`), a
 * name may differ from its canonical form only by letter case, one trailing dot, or Unicode instead
 * of punycode (`ｍodels.test` with a full-width letter is refused: write `models.test`). A literal
 * passes the same checks as an entry of `addresses`: `0.0.0.0`, `[::]`, broadcast, multicast,
 * link-local IPv6 and IPv6 forms of an IPv4 are refused.
 */
export function parseAllowOrigin(origin: unknown): {
  readonly scheme: 'http:' | 'https:';
  readonly host: string;
  readonly port: number;
  readonly literal: string | null;
  readonly range: AllowedRange | null;
} {
  if (typeof origin !== 'string') {
    throw new Error(`origin ${valueText(origin)} is not a string`);
  }
  if (ALLOW_RULE_LIMITS.originForbiddenChars.test(origin)) {
    throw new Error(
      `origin ${JSON.stringify(origin)}: whitespace and control characters are not written in a rule`,
    );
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
  if (authority.includes('%')) {
    throw new Error(`origin "${origin}": percent-encoding is not written in a rule; write the host as it is`);
  }
  try {
    new URL(origin);
  } catch {
    throw new Error(`origin "${origin}" does not parse as a URL`);
  }
  const written = parts.bracketed ? `[${parts.host}]` : parts.host;
  const canonical = canonicalizeHost(written, HOST_PORT_MODE.forbid);
  if (parts.port !== null && !ALLOW_RULE_LIMITS.portText.test(parts.port)) {
    throw new Error(`origin "${origin}": write the port without leading zeros, as ${Number(parts.port)}`);
  }
  const port =
    parts.port === null ? (scheme === 'https:' ? DEFAULT_PORT.https : DEFAULT_PORT.http) : Number(parts.port);
  if (canonical.kind === 'name') {
    const asWritten = written.toLowerCase().replace(IP_ADDRESS_SYNTAX.singleTrailingDot, '');
    if (asWritten !== canonical.name && asWritten !== domainToUnicode(canonical.name)) {
      throw new Error(`origin "${origin}": write the host as ${canonical.name}`);
    }
    return { scheme, host: canonical.name, port, literal: null, range: null };
  }
  if (canonical.kind !== 'literal') {
    throw new Error(`origin "${origin}": the host does not parse`);
  }
  // What the literal means first (a mapped form is "write the IPv4", not "write it canonically").
  let range: AllowedRange;
  try {
    range = parseAllowedRange(canonical.address);
  } catch (error) {
    throw new Error(`origin "${origin}": ${(error as Error).message}`);
  }
  if (written.toLowerCase() !== canonical.hostname) {
    throw new Error(`origin "${origin}": write the address literal canonically, as ${canonical.hostname}`);
  }
  return { scheme, host: canonical.hostname, port, literal: canonical.address, range };
}
