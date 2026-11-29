import { IP_ADDRESS } from './constants/ip-address.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';

/** A host split into parts before classification. */
export interface HostParts {
  /** A name, IPv4 in any form, or IPv6 without brackets and without a zone. */
  readonly host: string;
  /** An IPv6 literal: in brackets or with two or more colons. */
  readonly ipv6: boolean;
  /** Was in brackets (`[::1]`, `[::1]:443`). */
  readonly bracketed: boolean;
  /** IPv6 zone (`eth0` from `fe80::1%eth0` or `[fe80::1%25eth0]`). */
  readonly zone: string | null;
  /** The port, if there was one (`8080` from `example.com:8080`). */
  readonly port: string | null;
}

const validPort = (port: string): boolean => {
  const value = Number(port);
  return value >= IP_ADDRESS.portMin && value <= IP_ADDRESS.portMax;
};

/**
 * `example.com:8080` → name and port; `[::1]:443` → IPv6 and port; `fe80::1%eth0` →
 * IPv6 and zone. A bare IPv6 carries no port: `::1:443` is an address too, so
 * more than one colon without brackets is always an IPv6 literal. Did not parse
 * (unclosed bracket, garbage after it, port outside 1–65535, empty zone) → null.
 */
export function splitHost(raw: string): HostParts | null {
  let host: string;
  let port: string | null = null;
  let bracketed = false;
  let ipv6: boolean;

  if (raw.startsWith('[')) {
    const close = raw.indexOf(']');
    if (close < 0) {
      return null;
    }
    host = raw.slice(1, close);
    const rest = raw.slice(close + 1);
    if (rest !== '') {
      const match = IP_ADDRESS_SYNTAX.portSuffix.exec(rest);
      if (match === null) {
        return null;
      }
      port = match[1] ?? '';
    }
    bracketed = true;
    ipv6 = true;
  } else {
    const parts = raw.split(':');
    ipv6 = parts.length > IP_ADDRESS.ipv6CompressedParts;
    if (parts.length === IP_ADDRESS.ipv6CompressedParts) {
      const [name = '', portText = ''] = parts;
      if (name === '' || !IP_ADDRESS_SYNTAX.port.test(portText)) {
        return null;
      }
      host = name;
      port = portText;
    } else {
      host = raw;
    }
  }
  if (port !== null && !validPort(port)) {
    return null;
  }

  let zone: string | null = null;
  const percent = host.indexOf('%');
  if (ipv6 && percent >= 0) {
    zone = host.slice(percent + 1);
    host = host.slice(0, percent);
    if (bracketed) {
      zone = zone.replace(IP_ADDRESS_SYNTAX.ipv6ZoneUrlEncoding, '');
    }
    if (!IP_ADDRESS_SYNTAX.ipv6Zone.test(zone)) {
      return null;
    }
  }

  return { host, ipv6, bracketed, zone, port };
}
