import type { CompiledPolicy } from './compile-policy';
import { HOST_PORT_MODE, type HostPortMode } from './constants/host-port-mode.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import { isBlockedAddress } from './is-blocked-ip';
import { parseIpv4 } from './parse-ipv4';
import { parseIpv6 } from './parse-ipv6';
import { splitHost } from './split-host';

const TRAILING_DOTS = /\.+$/;

/** Result of the host form check: a rejection reason or the host for the resolver. */
export type HostClassification =
  | { readonly reason: string }
  | {
      readonly reason: null;
      /** The host as the HTTP client will understand it (WHATWG URL): `0x7f.1` -> `127.0.0.1`, IPv6 in brackets. */
      readonly hostname: string;
      /** An address literal: no DNS needed. */
      readonly literal: boolean;
    };

/** `[2001:DB8::1]` -> `[2001:db8::1]` (WHATWG URL); the address is already parsed by parseIpv6. */
function canonicalIpv6(address: string): string {
  try {
    return new URL(`http://[${address}]/`).hostname;
  } catch {
    return `[${address.toLowerCase()}]`;
  }
}

/** `allowPort` from the settings -> mode: not set means the previous behaviour, `false` means a port is forbidden in any form. */
export function hostPortMode(allowPort: boolean | undefined): HostPortMode {
  if (allowPort === true) {
    return HOST_PORT_MODE.strip;
  }
  return allowPort === false ? HOST_PORT_MODE.forbid : HOST_PORT_MODE.legacy;
}

/**
 * The shared part of `nonPublicHostReason` and `nonPublicResolvedReason`: host form,
 * address literal, name zone. DNS is not asked.
 */
export function classifyHost(
  host: string,
  policy: CompiledPolicy,
  portMode: HostPortMode,
): HostClassification {
  const raw = (host ?? '').trim();
  if (!raw) {
    return { reason: 'empty host' };
  }
  if (IP_ADDRESS_SYNTAX.forbiddenHostChars.test(raw)) {
    return { reason: `invalid characters in host "${raw}"` };
  }

  const parts = splitHost(raw);
  if (parts === null) {
    return { reason: `host "${raw}" does not parse` };
  }
  // `[IPv6]:port` was parsed before too (WHATWG URL stripped the port): without the option it
  // stays that way; an explicit `allowPort: false` forbids the port for it too: otherwise the port prohibition
  // is bypassed with brackets (`[2606:4700::1111]:8080` passed as "without a port").
  const portRefused =
    portMode === HOST_PORT_MODE.forbid || (portMode === HOST_PORT_MODE.legacy && !parts.bracketed);
  if (parts.port !== null && portRefused) {
    return {
      reason: `host "${raw}" has port ${parts.port}: a host without a port is expected (the allowPort option strips the port)`,
    };
  }

  if (parts.ipv6) {
    if (parseIpv6(parts.host) === null) {
      return { reason: `host "${raw}" does not parse` };
    }
    const hostname = canonicalIpv6(parts.host);
    if (parts.zone !== null) {
      // The zone is stripped for classification; the address with a zone itself is always a rejection.
      const shown = `${hostname.slice(0, -1)}%${parts.zone}]`;
      return {
        reason: isBlockedAddress(parts.host, policy)
          ? `address ${shown} is not public`
          : `address ${shown}: zone "${parts.zone}" on a global address is a non-standard form, treated as non-public`,
      };
    }
    return isBlockedAddress(hostname, policy)
      ? { reason: `address ${hostname} is not public` }
      : { reason: null, hostname, literal: true };
  }

  let hostname: string;
  try {
    hostname = new URL(`http://${parts.host}/`).hostname;
  } catch {
    return { reason: `host "${raw}" does not parse` };
  }

  if (hostname.startsWith('[') || parseIpv4(hostname)) {
    return isBlockedAddress(hostname, policy)
      ? { reason: `address ${hostname} is not public` }
      : { reason: null, hostname, literal: true };
  }

  const name = hostname.replace(TRAILING_DOTS, '').toLowerCase();
  if (!name.includes('.')) {
    return { reason: `name "${name}" without a dot does not resolve publicly` };
  }

  const inZone = (suffix: string): boolean => name === suffix || name.endsWith(`.${suffix}`);
  const builtIn = policy.nameSuffixes.find(inZone);
  if (builtIn !== undefined) {
    return { reason: `name "${name}" in zone .${builtIn} does not resolve publicly` };
  }
  const extra = policy.extraNameSuffixes.find(inZone);
  if (extra !== undefined) {
    return {
      reason: `name "${name}" in zone .${extra} is forbidden by the extraBlockedNameSuffixes setting`,
    };
  }

  return { reason: null, hostname, literal: false };
}
