import { allowRuleKey } from './allow-rule-key';
import { ALLOW_RULE_LIMITS } from './constants/allow-rule-limits.constant';
import { ALLOW_RULES_BRAND } from './constants/allow-rules-brand.constant';
import { COMPILED_ALLOW_RULES } from './constants/compiled-allow-rules.constant';
import { DEFAULT_PORT } from './constants/default-port.constant';
import { findAllowRule } from './find-allow-rule';
import { parseAllowOrigin } from './parse-allow-origin';
import { parseAllowedRange } from './parse-allowed-range';
import { parseIpv4 } from './parse-ipv4';
import { parseIpv6 } from './parse-ipv6';
import type { AllowRule } from './types/allow-rule.type';
import type { AllowRules } from './types/allow-rules.type';
import type { CompiledAllowRule } from './types/compiled-allow-rule.type';
import type { CompiledAllowRules } from './types/compiled-allow-rules.type';
import { valueText } from './value-text';

/**
 * Validates a list of allow rules and builds the public frozen object plus its compiled form,
 * registered in `COMPILED_ALLOW_RULES`. Every mistake is an exception naming the rule by index and
 * label: an unknown key (`adresses`), a malformed origin, a name without addresses, a literal with
 * addresses, a bad address, a duplicate origin or label. An empty list is valid and admits nothing.
 */
export function compileAllowRules(input: unknown, where: string): CompiledAllowRules {
  if (!Array.isArray(input)) {
    throw new Error(`${where}: the rules must be an array, got ${valueText(input)}`);
  }
  const rules: CompiledAllowRule[] = [];
  const source: AllowRule[] = [];
  const byKey = new Map<string, CompiledAllowRule>();
  const byHost = new Map<string, CompiledAllowRule[]>();
  const labels = new Set<string>();
  for (const [index, raw] of (input as unknown[]).entries()) {
    const prototype = typeof raw === 'object' && raw !== null ? Object.getPrototypeOf(raw) : undefined;
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error(`${where}: rule #${index} is not a plain object: ${valueText(raw)}`);
    }
    const rule = raw as Record<string, unknown>;
    const given = typeof rule.label === 'string' ? `"${rule.label}"` : valueText(rule.origin);
    const fail = (problem: string): never => {
      throw new Error(`${where}: rule #${index} (${given}): ${problem}`);
    };
    const unknown = Object.keys(rule).filter(
      (key) => !(ALLOW_RULE_LIMITS.keys as readonly string[]).includes(key),
    );
    if (unknown.length > 0) {
      fail(
        `unknown key ${unknown.map((key) => `"${key}"`).join(', ')}; a rule has ${ALLOW_RULE_LIMITS.keys.join(', ')}`,
      );
    }
    let origin: ReturnType<typeof parseAllowOrigin>;
    try {
      origin = parseAllowOrigin(rule.origin);
    } catch (error) {
      return fail((error as Error).message);
    }
    const canonicalOrigin = `${origin.scheme}//${origin.host}:${origin.port}`;
    let label = canonicalOrigin;
    if (rule.label !== undefined) {
      if (typeof rule.label !== 'string' || rule.label === '') {
        fail('the label must be a non-empty string');
      }
      label = rule.label as string;
      if (label.length > ALLOW_RULE_LIMITS.labelMaxLength) {
        fail(`the label is longer than ${ALLOW_RULE_LIMITS.labelMaxLength} characters`);
      }
      if (ALLOW_RULE_LIMITS.labelControlChars.test(label)) {
        fail('the label has control characters');
      }
    }
    if (labels.has(label)) {
      fail(`the label "${label}" is already used by another rule`);
    }
    const key = allowRuleKey(origin.scheme, origin.host, origin.port);
    const twin = byKey.get(key);
    if (twin !== undefined) {
      fail(
        `the origin ${canonicalOrigin} is already named by rule #${twin.index} ("${twin.label}"): merge their addresses into one rule`,
      );
    }
    const addresses = rule.addresses;
    let ranges: CompiledAllowRule['ranges'];
    if (origin.literal !== null) {
      if (addresses !== undefined) {
        fail('a literal origin takes no addresses: the literal is the address');
      }
      const v4 = parseIpv4(origin.literal);
      ranges =
        v4 === null
          ? [
              {
                family: 6,
                subnet: [parseIpv6(origin.literal) as Uint8Array, 128],
              },
            ]
          : [{ family: 4, subnet: [v4, 32] }];
    } else {
      if (!Array.isArray(addresses) || addresses.length === 0) {
        fail(
          'a name origin needs addresses: the IPs or CIDRs every DNS answer must lie in (without them the rule would trust DNS)',
        );
      }
      try {
        ranges = (addresses as unknown[]).map(parseAllowedRange);
      } catch (error) {
        return fail((error as Error).message);
      }
    }
    const entry: CompiledAllowRule = Object.freeze({
      index,
      label,
      scheme: origin.scheme,
      host: origin.host,
      port: origin.port,
      key,
      literal: origin.literal,
      ranges: Object.freeze(ranges),
    });
    rules.push(entry);
    labels.add(label);
    byKey.set(key, entry);
    byHost.set(origin.host, [...(byHost.get(origin.host) ?? []), entry]);
    source.push(
      Object.freeze({
        origin: rule.origin as string,
        ...(addresses === undefined ? {} : { addresses: Object.freeze([...(addresses as string[])]) }),
        ...(rule.label === undefined ? {} : { label }),
      }),
    );
  }

  const match = (url: string | URL): string | null => {
    let parsed: URL;
    try {
      parsed = url instanceof URL ? url : new URL(String(url));
    } catch {
      return null;
    }
    // ws and wss connect through the same clients as http and https: plain TCP or TLS.
    const scheme =
      parsed.protocol === 'ws:' ? 'http:' : parsed.protocol === 'wss:' ? 'https:' : parsed.protocol;
    const port =
      parsed.port === ''
        ? scheme === 'https:'
          ? DEFAULT_PORT.https
          : DEFAULT_PORT.http
        : Number(parsed.port);
    return findAllowRule(byKey, scheme, parsed.hostname, port, port)?.label ?? null;
  };
  const publicRules: AllowRules = {
    size: rules.length,
    labels: Object.freeze(rules.map((rule) => rule.label)),
    match,
  };
  Object.defineProperty(publicRules, ALLOW_RULES_BRAND, {
    value: Object.freeze(source),
    enumerable: false,
  });
  Object.freeze(publicRules);
  const compiled: CompiledAllowRules = Object.freeze({
    rules: Object.freeze(rules),
    byKey,
    byHost,
    source: publicRules,
  });
  COMPILED_ALLOW_RULES.set(publicRules, compiled);
  return compiled;
}
