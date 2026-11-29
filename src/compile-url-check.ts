import { classifyHost } from './classify-host';
import { compileAllowedPorts } from './compile-allowed-ports';
import { compileAllowedSchemes } from './compile-allowed-schemes';
import { compilePolicy } from './compile-policy';
import { BLOCK_STAGE } from './constants/block-stage.constant';
import { HOST_PORT_MODE } from './constants/host-port-mode.constant';
import type { UrlCheckOptions } from './types/url-check-options.type';
import type { UrlVerdict } from './types/url-verdict.type';
import { valueText } from './value-text';

/**
 * Checks the whole URL, the settings parsed once: scheme, port (explicit or
 * the scheme port), host by the same classification as `nonPublicHostReason`
 * (WHATWG URL has already brought the host into the form it will be connected by). DNS is
 * not asked here: the guarded connection checks the name.
 */
export function compileUrlCheck(options: UrlCheckOptions = {}): (url: string | URL) => UrlVerdict | null {
  const policy = compilePolicy(options);
  const ports = compileAllowedPorts(options.allowedPorts);
  const schemes = compileAllowedSchemes(options.allowedSchemes);
  return (input) => {
    let url: URL;
    try {
      url = input instanceof URL ? input : new URL(input);
    } catch {
      return {
        stage: BLOCK_STAGE.host,
        reason: `URL "${valueText(input)}" does not parse`,
        target: valueText(input),
      };
    }
    if (!schemes.has(url.protocol)) {
      return {
        stage: BLOCK_STAGE.scheme,
        reason: `scheme ${url.protocol} is outside the allowed ones (${[...schemes].join(', ')}): the allowedSchemes setting`,
        target: url.hostname,
      };
    }
    const host = classifyHost(url.hostname, policy, HOST_PORT_MODE.forbid);
    if (host.reason !== null) {
      return { stage: BLOCK_STAGE.host, reason: host.reason, target: url.hostname };
    }
    if (ports !== null) {
      // WHATWG URL does not put the default scheme port into `port`: `https://h/` gives ''.
      const port =
        url.port === ''
          ? url.protocol === 'https:'
            ? 443
            : url.protocol === 'http:'
              ? 80
              : NaN
          : Number(url.port);
      if (!ports.has(port)) {
        return {
          stage: BLOCK_STAGE.port,
          reason: `port ${url.port || '(of the scheme)'} is outside the allowed ones (${[...ports].join(', ')}): the allowedPorts setting`,
          target: url.hostname,
        };
      }
    }
    return null;
  };
}
