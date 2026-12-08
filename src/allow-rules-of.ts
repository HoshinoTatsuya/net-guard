import { compileAllowRules } from './compile-allow-rules';
import { ALLOW_RULES_BRAND } from './constants/allow-rules-brand.constant';
import { COMPILED_ALLOW_RULES } from './constants/compiled-allow-rules.constant';
import type { CompiledAllowRules } from './types/compiled-allow-rules.type';
import { valueText } from './value-text';

/**
 * The `allow` option -> the compiled rules, or null without it. Only an `AllowRules` object is
 * accepted: this copy's (compiled already) or another copy's in the same process (recognised by the
 * `Symbol.for` brand, its source validated again and cached). A raw array or anything else is an
 * exception at creation, never a silently ignored allowance.
 */
export function allowRulesOf(allow: unknown, where: string): CompiledAllowRules | null {
  if (allow === undefined) {
    return null;
  }
  if (typeof allow !== 'object' || allow === null || Array.isArray(allow)) {
    throw new Error(
      `${where}: allow must be the object createAllowRules() returns, got ${Array.isArray(allow) ? 'an array' : valueText(allow)}: ` +
        'pass createAllowRules([...]) and the same object to every client',
    );
  }
  const known = COMPILED_ALLOW_RULES.get(allow);
  if (known !== undefined) {
    return known;
  }
  const source = (allow as { [ALLOW_RULES_BRAND]?: unknown })[ALLOW_RULES_BRAND];
  if (source === undefined) {
    throw new Error(`${where}: allow is not an object from createAllowRules(): pass createAllowRules([...])`);
  }
  const compiled = compileAllowRules(source, `${where}: allow (from another copy of net-guard)`);
  COMPILED_ALLOW_RULES.set(allow, compiled);
  return compiled;
}
