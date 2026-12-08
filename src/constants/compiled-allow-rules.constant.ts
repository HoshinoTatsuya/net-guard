import type { CompiledAllowRules } from '../types/compiled-allow-rules.type';

/**
 * The compiled form of every `AllowRules` object this copy has seen: its own (filled by
 * `createAllowRules`) and another copy's (filled on first use, after validating the source again).
 */
export const COMPILED_ALLOW_RULES = new WeakMap<object, CompiledAllowRules>();
