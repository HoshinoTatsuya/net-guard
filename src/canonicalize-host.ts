import { canonicalIpv6 } from './canonical-ipv6';
import { HOST_PORT_MODE, type HostPortMode } from './constants/host-port-mode.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import { parseIpv4 } from './parse-ipv4';
import { parseIpv6 } from './parse-ipv6';
import { splitHost } from './split-host';
import type { CanonicalHost } from './types/canonical-host.type';

/**
 * The one canonicalizer of the package: the host of a request, of a DNS question and of an allow
 * rule pass through this function, so they cannot be brought into different forms. WHATWG URL
 * reads names and IPv4 in every form (`0x7f.1`, `2130706433` -> `127.0.0.1`, upper case, IDN ->
 * punycode); IPv6 is parsed by `parseIpv6` and written by WHATWG URL. A name is compared without
 * trailing dots (`models.internal.` is the same FQDN). No policy is applied here: whether the host
 * is public is `classifyHost`'s decision.
 */
export function canonicalizeHost(host: string, portMode: HostPortMode): CanonicalHost {
  const raw = (host ?? '').trim();
  if (!raw) {
    return { kind: 'invalid', failure: 'empty' };
  }
  if (IP_ADDRESS_SYNTAX.forbiddenHostChars.test(raw)) {
    return { kind: 'invalid', failure: 'chars' };
  }
  const parts = splitHost(raw);
  if (parts === null) {
    return { kind: 'invalid', failure: 'parse' };
  }
  // `[IPv6]:port` was parsed before too (WHATWG URL stripped the port): without the option it
  // stays that way; an explicit `allowPort: false` forbids the port for it too: otherwise the port prohibition
  // is bypassed with brackets (`[2606:4700::1111]:8080` passed as "without a port").
  const portRefused =
    portMode === HOST_PORT_MODE.forbid || (portMode === HOST_PORT_MODE.legacy && !parts.bracketed);
  if (parts.port !== null && portRefused) {
    return { kind: 'port', port: parts.port };
  }

  if (parts.ipv6) {
    if (parseIpv6(parts.host) === null) {
      return { kind: 'invalid', failure: 'parse' };
    }
    const hostname = canonicalIpv6(parts.host);
    if (parts.zone !== null) {
      return { kind: 'zone', hostname, address: parts.host, zone: parts.zone };
    }
    return { kind: 'literal', hostname, address: hostname.slice(1, -1) };
  }

  let hostname: string;
  try {
    hostname = new URL(`http://${parts.host}/`).hostname;
  } catch {
    return { kind: 'invalid', failure: 'parse' };
  }
  if (hostname.startsWith('[')) {
    return { kind: 'literal', hostname, address: hostname.slice(1, -1) };
  }
  if (parseIpv4(hostname)) {
    return { kind: 'literal', hostname, address: hostname };
  }
  const name = hostname.replace(IP_ADDRESS_SYNTAX.trailingDots, '').toLowerCase();
  // `.` and `..` are dots only: no name is left to resolve or to match.
  if (name === '') {
    return { kind: 'invalid', failure: 'parse' };
  }
  return { kind: 'name', hostname, name };
}
