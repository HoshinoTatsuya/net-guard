import { allowRuleKey } from './allow-rule-key';
import { ALLOW_RULE_LIMITS } from './constants/allow-rule-limits.constant';
import { ALLOW_RULES_BRAND } from './constants/allow-rules-brand.constant';
import { COMPILED_ALLOW_RULES } from './constants/compiled-allow-rules.constant';
import { SCHEME_TRANSPORT } from './constants/scheme-transport.constant';
import { findAllowRule } from './find-allow-rule';
import { parseAllowOrigin } from './parse-allow-origin';
import { parseAllowedRange } from './parse-allowed-range';
import { snapshotAddresses } from './snapshot-addresses';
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
    // Every field is read exactly once, into plain values: the compiled rule and the stored source
    // (which another copy of the package recompiles) are built from the same snapshot, so a getter
    // or a proxy cannot make them differ. Accessor properties are refused outright: a rule is data.
    const descriptors = Object.getOwnPropertyDescriptors(raw as object);
    const shownLabel: unknown = descriptors.label?.value;
    const given = typeof shownLabel === 'string' ? `"${shownLabel}"` : valueText(descriptors.origin?.value);
    const fail = (problem: string): never => {
      throw new Error(`${where}: rule #${index} (${given}): ${problem}`);
    };
    const unknown = Object.keys(descriptors).filter(
      (key) =>
        descriptors[key]?.enumerable === true && !(ALLOW_RULE_LIMITS.keys as readonly string[]).includes(key),
    );
    if (unknown.length > 0) {
      fail(
        `unknown key ${unknown.map((key) => `"${key}"`).join(', ')}; a rule has ${ALLOW_RULE_LIMITS.keys.join(', ')}`,
      );
    }
    const accessor = ALLOW_RULE_LIMITS.keys.find((key) => {
      const descriptor = descriptors[key];
      return descriptor !== undefined && !('value' in descriptor);
    });
    if (accessor !== undefined) {
      fail(`"${accessor}" is a getter or setter; a rule is plain data`);
    }
    const rule = {
      origin: descriptors.origin?.value as unknown,
      label: shownLabel,
      addresses: snapshotAddresses(descriptors.addresses?.value, fail),
    };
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
        fail('the label has control characters or invisible formatting (bidi, zero-width, unassigned)');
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
    if (origin.range !== null) {
      if (addresses !== undefined) {
        fail('a literal origin takes no addresses: the literal is the address');
      }
      ranges = [origin.range];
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
        ...(addresses === undefined ? {} : { addresses: Object.freeze(addresses as string[]) }),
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
    // ws and wss connect through the same clients as http and https: plain TCP or TLS. Userinfo is
    // not part of the origin: the host decides, as at connect time (the URL check refuses such a URL
    // on its own, before any rule).
    const transport = Object.hasOwn(SCHEME_TRANSPORT, parsed.protocol)
      ? SCHEME_TRANSPORT[parsed.protocol]
      : undefined;
    if (transport === undefined) {
      return null;
    }
    const port = parsed.port === '' ? transport.port : Number(parsed.port);
    return findAllowRule(byKey, transport.scheme, parsed.hostname, port, port)?.label ?? null;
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
