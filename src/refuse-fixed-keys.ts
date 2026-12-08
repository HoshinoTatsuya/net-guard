/**
 * An exception at creation when the caller's client settings set a key the guard fixes: the instance
 * would connect around the guarded agents. `kept` names values that equal the guard's own (got's
 * `http2: false`) and so change nothing.
 */
export function refuseFixedKeys(
  factory: string,
  settings: object,
  keys: readonly string[],
  kept: (key: string, value: unknown) => boolean = () => false,
): void {
  for (const key of keys) {
    const value = (settings as Record<string, unknown>)[key];
    if (value !== undefined && !kept(key, value)) {
      throw new Error(`${factory}: ${key} is set by the guard; the instance would connect around it`);
    }
  }
}
