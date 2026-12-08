import type { BlockedDestinationError } from './blocked-destination.error';
import { netGuardState } from './net-guard-state';
import type { OnBlocked } from './types/on-blocked.type';
import { valueText } from './value-text';

/**
 * Records a rejection: the step counter (`netGuardStats()`) and the audit hook. An exception
 * in the hook does not cancel the rejection: it becomes a process warning: an audit
 * hook broken by a typo must neither let requests through nor stay silent.
 */
export function reportBlocked(error: BlockedDestinationError, onBlocked: OnBlocked | undefined): void {
  const { blocked } = netGuardState();
  blocked.set(error.stage, (blocked.get(error.stage) ?? 0) + 1);
  if (onBlocked === undefined) {
    return;
  }
  try {
    onBlocked({
      stage: error.stage,
      target: error.hostname,
      reason: error.reason,
      address: error.address,
      rule: error.rule,
    });
  } catch (hookError) {
    process.emitWarning(
      `net-guard: the onBlocked hook threw an exception (the rejection stands): ${hookError instanceof Error ? hookError.message : valueText(hookError)}`,
      { code: 'NET_GUARD_ON_BLOCKED_FAILED' },
    );
  }
}
