import { netGuardState } from './net-guard-state';
import type { AllowedEvent } from './types/allowed-event.type';
import type { OnAllowedByRule } from './types/on-allowed-by-rule.type';
import { valueText } from './value-text';

/**
 * Records an admission by an allow rule: the per-label counter (`netGuardStats().allowed`) and the
 * audit hook. An exception in the hook does not change the decision (the connection proceeds): it
 * becomes a process warning, so a hook broken by a typo neither breaks internal calls nor stays silent.
 */
export function reportAllowed(event: AllowedEvent, onAllowedByRule: OnAllowedByRule | undefined): void {
  const state = netGuardState();
  state.allowed ??= new Map();
  state.allowed.set(event.rule, (state.allowed.get(event.rule) ?? 0) + 1);
  if (onAllowedByRule === undefined) {
    return;
  }
  try {
    onAllowedByRule(event);
  } catch (hookError) {
    process.emitWarning(
      `net-guard: the onAllowedByRule hook threw an exception (the connection proceeds): ${hookError instanceof Error ? hookError.message : valueText(hookError)}`,
      { code: 'NET_GUARD_ON_ALLOWED_FAILED' },
    );
  }
}
