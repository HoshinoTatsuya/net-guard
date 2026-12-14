import { writeDispatcherSlot } from './write-dispatcher-slot';

/** Puts a global dispatcher slot back to the descriptor saved before `installProcessGuard` wrote it. */
export function restoreDispatcherSlot(
  realm: object,
  slot: symbol,
  saved: PropertyDescriptor | undefined,
): void {
  const current = Object.getOwnPropertyDescriptor(realm, slot);
  if (saved === undefined) {
    if (current?.configurable === true) {
      Reflect.deleteProperty(realm, slot);
    } else if (current !== undefined) {
      writeDispatcherSlot(realm, slot, undefined);
    }
    return;
  }
  if (current === undefined || current.configurable === true) {
    Object.defineProperty(realm, slot, saved);
    return;
  }
  writeDispatcherSlot(realm, slot, saved.value);
}
