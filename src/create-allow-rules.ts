import { compileAllowRules } from './compile-allow-rules';
import type { AllowRule } from './types/allow-rule.type';
import type { AllowRules } from './types/allow-rules.type';

/**
 * Exact allow rules: each admits one origin (scheme, host, port) and, for a name, only the
 * addresses it names. Both sides are checked at connect time, on the DNS answer the socket uses:
 * an allowed name that resolves elsewhere is refused (stage `rule-address`), and another name
 * pointed at an allowed address is judged by the usual policy. Validated here: a typo is an
 * exception, `[]` is valid and admits nothing.
 *
 * ```ts
 * const allow = createAllowRules([
 *   { origin: 'https://models.internal:8443', addresses: ['10.20.0.0/24'], label: 'models' },
 *   { origin: 'http://10.0.0.5:8080', label: 'legacy-billing' },
 * ]);
 * const internal = createGuardedDispatcher(undici, { allow });
 * ```
 *
 * Pass the same object to every client of the application's own calls (agents, undici, http2,
 * proxy agents); the safe fetch takes it from its dispatcher. Put rules on the client the
 * application uses for itself, not on the client that fetches user-supplied URLs: there a rule
 * means "users may reach this origin", redirects included.
 */
export function createAllowRules(rules: readonly AllowRule[]): AllowRules {
  return compileAllowRules(rules, 'createAllowRules').source;
}
