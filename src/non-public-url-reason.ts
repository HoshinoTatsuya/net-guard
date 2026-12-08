import { compileUrlCheck } from './compile-url-check';
import { CHECK_ONLY } from './constants/check-only.constant';
import { refuseAllowOption } from './refuse-allow-option';
import type { UrlCheckOptions } from './types/url-check-options.type';

/**
 * Why a URL is not a public target, or null. The scheme (http/https by default),
 * the port (80/443 by default: SSRF to an internal port of a public host) and the host
 * (as in `nonPublicHostReason`). Parsing is WHATWG URL only.
 *
 * ```ts
 * nonPublicUrlReason('http://example.com:6379/'); // 'port 6379 is outside the allowed ones (80, 443) …'
 * nonPublicUrlReason('file:///etc/passwd');        // 'scheme file: is outside the allowed ones …'
 * ```
 *
 * DNS is not asked here: checking a name by its addresses is `nonPublicResolvedReason`
 * or the guarded connection.
 */
export function nonPublicUrlReason(url: string | URL, options?: UrlCheckOptions): string | null {
  refuseAllowOption(options, 'nonPublicUrlReason', CHECK_ONLY);
  return compileUrlCheck(options)(url)?.reason ?? null;
}
