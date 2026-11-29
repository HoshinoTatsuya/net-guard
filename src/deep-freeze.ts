/**
 * Freeze an exported value entirely, with nested objects and
 * arrays. `as const` is only a type: without freezing, any dependency
 * of the consumer could rewrite a dictionary for the whole process (`LIST.length = 0`
 * silently turned the check off). A regular expression with the g or y flag in a shared
 * dictionary is a rejection at load: its `lastIndex` is shared mutable state,
 * and frozen it would crash on the first `replace`. Set and Map are a rejection too:
 * freezing does not prevent `add` and `set`.
 */
export function deepFreeze(value: unknown, seen: WeakSet<object> = new WeakSet()): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return;
  }
  seen.add(value);
  if (value instanceof RegExp && (value.global || value.sticky)) {
    throw new Error(
      `regular expression /${value.source}/${value.flags} in a frozen dictionary: the g or y flag`,
    );
  }
  if (value instanceof Set || value instanceof Map) {
    throw new Error(
      `${value.constructor.name} in a frozen dictionary: freezing does not prevent changing its contents`,
    );
  }
  Object.freeze(value);
  for (const inner of Object.values(value)) {
    deepFreeze(inner, seen);
  }
}
