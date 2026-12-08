import { canonicalizeHost } from './canonicalize-host';
import type { CompiledPolicy } from './compile-policy';
import { HOST_PORT_MODE, type HostPortMode } from './constants/host-port-mode.constant';
import { isBlockedAddress } from './is-blocked-ip';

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

/** `allowPort` from the settings -> mode: not set means the previous behaviour, `false` means a port is forbidden in any form. */
export function hostPortMode(allowPort: boolean | undefined): HostPortMode {
  if (allowPort === true) {
    return HOST_PORT_MODE.strip;
  }
  return allowPort === false ? HOST_PORT_MODE.forbid : HOST_PORT_MODE.legacy;
}

/**
 * The shared part of `nonPublicHostReason` and `nonPublicResolvedReason`: host form,
 * address literal, name zone. DNS is not asked. The form itself comes from `canonicalizeHost`,
 * the same function allow rules are matched by.
 */
export function classifyHost(
  host: string,
  policy: CompiledPolicy,
  portMode: HostPortMode,
): HostClassification {
  const raw = (host ?? '').trim();
  const canonical = canonicalizeHost(host, portMode);
  switch (canonical.kind) {
    case 'invalid':
      if (canonical.failure === 'empty') {
        return { reason: 'empty host' };
      }
      return canonical.failure === 'chars'
        ? { reason: `invalid characters in host "${raw}"` }
        : { reason: `host "${raw}" does not parse` };
    case 'port':
      return {
        reason: `host "${raw}" has port ${canonical.port}: a host without a port is expected (the allowPort option strips the port)`,
      };
    case 'zone': {
      // The zone is stripped for classification; the address with a zone itself is always a rejection.
      const shown = `${canonical.hostname.slice(0, -1)}%${canonical.zone}]`;
      return {
        reason: isBlockedAddress(canonical.address, policy)
          ? `address ${shown} is not public`
          : `address ${shown}: zone "${canonical.zone}" on a global address is a non-standard form, treated as non-public`,
      };
    }
    case 'literal':
      return isBlockedAddress(canonical.hostname, policy)
        ? { reason: `address ${canonical.hostname} is not public` }
        : { reason: null, hostname: canonical.hostname, literal: true };
    case 'name':
      break;
  }

  const { name, hostname } = canonical;
  if (!name.includes('.')) {
    return { reason: `name "${name}" without a dot does not resolve publicly` };
  }

  const inZone = (suffix: string): boolean => name === suffix || name.endsWith(`.${suffix}`);
  const builtIn = policy.nameSuffixes.find(inZone);
  if (builtIn !== undefined) {
    return {
      reason: `name "${name}" in zone .${builtIn} does not resolve publicly`,
    };
  }
  const extra = policy.extraNameSuffixes.find(inZone);
  if (extra !== undefined) {
    return {
      reason: `name "${name}" in zone .${extra} is forbidden by the extraBlockedNameSuffixes setting`,
    };
  }

  return { reason: null, hostname, literal: false };
}
