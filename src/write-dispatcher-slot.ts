/**
 * Writes a global dispatcher slot. An existing slot keeps its attributes (undici defines it
 * writable and not configurable) and only gets the value; a missing one is created writable,
 * not enumerable and configurable, so that restoring can remove it again.
 */
export function writeDispatcherSlot(realm: object, slot: symbol, value: unknown): void {
  if (Object.getOwnPropertyDescriptor(realm, slot) === undefined) {
    Object.defineProperty(realm, slot, { value, writable: true, enumerable: false, configurable: true });
    return;
  }
  Object.defineProperty(realm, slot, { value });
}
