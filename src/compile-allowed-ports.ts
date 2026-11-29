import { IP_ADDRESS } from './constants/ip-address.constant';
import { NET_GUARD_DEFAULTS } from './constants/net-guard-defaults.constant';
import { shownValue } from './shown-value';
import type { AllowedPorts } from './types/allowed-ports.type';
import { valueText } from './value-text';

/**
 * `allowedPorts` from the settings -> a set (null means `'any'`, the port is not checked).
 * An empty list, a fraction, a port outside 1–65535 is an exception: an empty list does not
 * mean "no restrictions", and a typo must not silently open ports.
 */
export function compileAllowedPorts(value: AllowedPorts | undefined): ReadonlySet<number> | null {
  if (value === 'any') {
    return null;
  }
  const ports = value ?? NET_GUARD_DEFAULTS.allowedPorts;
  if (!Array.isArray(ports) || ports.length === 0) {
    throw new Error(`allowedPorts must be a non-empty list of ports or 'any', got ${shownValue(value)}`);
  }
  for (const port of ports) {
    if (!Number.isInteger(port) || port < IP_ADDRESS.portMin || port > IP_ADDRESS.portMax) {
      throw new Error(
        `allowedPorts: port ${valueText(port)}: an integer from ${IP_ADDRESS.portMin} to ${IP_ADDRESS.portMax} is expected`,
      );
    }
  }
  return new Set(ports);
}
