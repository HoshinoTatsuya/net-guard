/**
 * The text of a thrown value, which does not throw itself. A regular value is like
 * `String(value)` (for an error, "Name: message"). But `String()` on a value without a
 * prototype (`Object.create(null)`) or with a throwing `toString` /
 * `Symbol.toPrimitive` throws a TypeError, in the branch that handles the rejection,
 * and the original rejection would be lost. Then it is `message` if that is a string, otherwise the object
 * tag.
 */
export function valueText(value: unknown): string {
  try {
    return String(value);
  } catch {
    try {
      const message = (value as { message?: unknown } | null)?.message;
      return typeof message === 'string' ? message : Object.prototype.toString.call(value);
    } catch {
      return '[value without text]';
    }
  }
}
