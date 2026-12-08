import { classifyHost, hostPortMode } from './classify-host';
import { compilePolicy } from './compile-policy';
import { CHECK_ONLY } from './constants/check-only.constant';
import { refuseAllowOption } from './refuse-allow-option';
import type { NonPublicHostOptions } from './types/net-guard-policy.type';

/**
 * Why the target host is not public, or null if it is public.
 *
 * The host is brought to the form in which the HTTP client will understand it, by the WHATWG
 * URL parser: `2130706433`, `0x7f.1` and `0177.0.0.1` become 127.0.0.1 and do not slip
 * past the list. A dotless name, `*.localhost`, `*.local`, `*.internal` and other
 * special-use zones do not resolve publicly: it is always somebody's internal network.
 *
 * IPv6 in brackets or as a bare literal (`::1`, `2606:4700::1111`); a zone
 * (`fe80::1%eth0`, `[fe80::1%25eth0]`) is stripped for classification, but an address
 * with a zone is always a rejection. A port (`example.com:8080`) is a rejection unless
 * `allowPort: true` is set; `[IPv6]:port` is stripped without the option (as before 0.2.0), with
 * an explicit `allowPort: false` it is a rejection too.
 *
 * `options`: extra subnets and name zones on top of the built-in ones.
 *
 * DNS is not asked here: a name that resolves to an internal address
 * is caught by `nonPublicResolvedReason`, `guardedLookup` or the connection address check.
 */
export function nonPublicHostReason(host: string, options?: NonPublicHostOptions): string | null {
  refuseAllowOption(options, 'nonPublicHostReason', CHECK_ONLY);
  return classifyHost(host, compilePolicy(options), hostPortMode(options?.allowPort)).reason;
}
