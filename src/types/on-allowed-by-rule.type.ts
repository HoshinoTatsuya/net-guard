import type { AllowedEvent } from './allowed-event.type';

/**
 * Audit hook: called once per connection an allow rule admitted (after the address check for a
 * name, at admission for a literal). An exception in the hook does not change the decision: the
 * connection proceeds and the exception becomes a process warning `NET_GUARD_ON_ALLOWED_FAILED`.
 */
export type OnAllowedByRule = (event: AllowedEvent) => void;
