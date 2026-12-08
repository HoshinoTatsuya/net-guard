import { assertRulesFitPolicy } from './assert-rules-fit-policy';
import { classifyHost } from './classify-host';
import { compileAllowedPorts } from './compile-allowed-ports';
import { compileAllowedSchemes } from './compile-allowed-schemes';
import { compilePolicy } from './compile-policy';
import { BLOCK_STAGE } from './constants/block-stage.constant';
import { HOST_PORT_MODE } from './constants/host-port-mode.constant';
import { SCHEME_TRANSPORT } from './constants/scheme-transport.constant';
import { findAllowRule } from './find-allow-rule';
import { nearMissRule } from './near-miss-rule';
import type { CompiledAllowRules } from './types/compiled-allow-rules.type';
import type { UrlCheckOptions } from './types/url-check-options.type';
import type { UrlVerdict } from './types/url-verdict.type';
import { valueText } from './value-text';

/**
 * Checks the whole URL, the settings parsed once: scheme, port (explicit or
 * the scheme port), host by the same classification as `nonPublicHostReason`
 * (WHATWG URL has already brought the host into the form it will be connected by). DNS is
 * not asked here: the guarded connection checks the name.
 *
 * With allow rules (the safe fetch takes them from its dispatcher), a URL whose origin a rule names
 * skips the host and port checks: the connector enforces the rule's addresses. A rule whose scheme
 * the settings do not allow, or that the settings' extras forbid, is an exception at creation.
 */
export function compileUrlCheck(
  options: UrlCheckOptions = {},
  rules: CompiledAllowRules | null = null,
  where = 'compileUrlCheck',
): (url: string | URL) => UrlVerdict | null {
  const policy = compilePolicy(options);
  const ports = compileAllowedPorts(options.allowedPorts);
  const schemes = compileAllowedSchemes(options.allowedSchemes);
  if (rules !== null) {
    assertRulesFitPolicy(rules, policy, where);
    const outside = rules.rules.find((rule) => !schemes.has(rule.scheme));
    if (outside !== undefined) {
      throw new Error(
        `${where}: allow rule #${outside.index} ("${outside.label}") names ${outside.scheme}, outside allowedSchemes (${[...schemes].join(', ')}): ` +
          'the settings say both "not this scheme" and "this origin"; remove one of the two',
      );
    }
  }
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
    // Credentials in the URL are refused before anything else is looked at: fetch refuses them
    // anyway, a client that sends them would send a secret the URL carried in plain text, and
    // `https://trusted.example@10.0.0.1/` reads to a person (and to a parser that splits at the
    // last `@` differently) as another host. Allow rule origins refuse userinfo too.
    if (url.username !== '' || url.password !== '') {
      return {
        stage: BLOCK_STAGE.userinfo,
        reason: `URL with credentials (user:password@ before the host ${url.hostname}): send them in a header, not in the URL`,
        target: url.hostname,
      };
    }
    // The default port of the scheme from the one shared table (ws: 80, wss: 443), NaN for a scheme
    // without one: such a URL needs an explicit port in allowedPorts.
    const defaultPort = Object.hasOwn(SCHEME_TRANSPORT, url.protocol)
      ? (SCHEME_TRANSPORT[url.protocol]?.port ?? Number.NaN)
      : Number.NaN;
    if (findAllowRule(rules?.byKey, url.protocol, url.hostname, url.port, defaultPort) !== undefined) {
      return null;
    }
    const near = nearMissRule(rules, url.hostname);
    const nearMiss = (verdict: UrlVerdict): UrlVerdict =>
      near === undefined
        ? verdict
        : {
            ...verdict,
            reason: `${verdict.reason}; allow rule "${near.label}" names another scheme or port`,
            rule: near.label,
          };
    const host = classifyHost(url.hostname, policy, HOST_PORT_MODE.forbid);
    if (host.reason !== null) {
      return nearMiss({
        stage: BLOCK_STAGE.host,
        reason: host.reason,
        target: url.hostname,
      });
    }
    if (ports !== null) {
      // WHATWG URL does not put the default scheme port into `port`: `https://h/` gives ''.
      const port = url.port === '' ? defaultPort : Number(url.port);
      if (!ports.has(port)) {
        return nearMiss({
          stage: BLOCK_STAGE.port,
          reason: `port ${url.port || '(of the scheme)'} is outside the allowed ones (${[...ports].join(', ')}): the allowedPorts setting`,
          target: url.hostname,
        });
      }
    }
    return null;
  };
}
