import { canonicalTarget } from './canonical-target';
import type { CompiledAllowRule } from './types/compiled-allow-rule.type';
import type { CompiledAllowRules } from './types/compiled-allow-rules.type';

/**
 * A rule naming this host with another scheme or port: the most common misconfiguration
 * (`http://h:8080` allowed, `https://h:8080` requested). Only reported, never admitted.
 */
export function nearMissRule(rules: CompiledAllowRules | null, host: string): CompiledAllowRule | undefined {
  if (rules === null) {
    return undefined;
  }
  const target = canonicalTarget(host);
  return target === null ? undefined : rules.byHost.get(target.text)?.[0];
}
