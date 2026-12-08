/**
 * The brand of an `AllowRules` object, a `Symbol.for` key so that another copy of the package in
 * the same process (a monorepo, two versions in dependencies) recognises it. Its value is the frozen
 * source rules: the receiving copy validates them again and never trusts another copy's compiled form.
 * The same key on a guarded dispatcher carries its rules to `createSafeFetch`.
 */
export const ALLOW_RULES_BRAND: unique symbol = Symbol.for('@hoshinotatsuya/net-guard/allow-rules');
