import { deepFreeze } from '../deep-freeze';
import { DEFAULT_PORT } from './default-port.constant';

/**
 * The connection under a URL scheme, the ONE table for the URL check (the default port of a URL
 * without one) and `AllowRules.match` (which rule scheme a URL connects as): `ws:` and `wss:` are
 * plain TCP and TLS on the http and https ports (RFC 6455). A scheme not here has no default port
 * the guard knows, so a URL of it without an explicit port is refused by the default `allowedPorts`.
 */
export const SCHEME_TRANSPORT: Readonly<
  Record<string, { readonly scheme: 'http:' | 'https:'; readonly port: number }>
> = {
  'http:': { scheme: 'http:', port: DEFAULT_PORT.http },
  'https:': { scheme: 'https:', port: DEFAULT_PORT.https },
  'ws:': { scheme: 'http:', port: DEFAULT_PORT.http },
  'wss:': { scheme: 'https:', port: DEFAULT_PORT.https },
};

deepFreeze(SCHEME_TRANSPORT);
