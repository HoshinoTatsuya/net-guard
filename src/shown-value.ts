import { valueText } from './value-text';

/**
 * A setting value for a rejection text, as JSON, as before (`[]`, `"x"`,
 * `{"a":1}`). `JSON.stringify` throws on a BigInt, a cycle and a throwing `toJSON`,
 * and then the "setting is invalid" rejection would be replaced by a TypeError from the message
 * string itself. In that case it is the value text, which does not throw itself.
 */
export function shownValue(value: unknown): string {
  try {
    return String(JSON.stringify(value));
  } catch {
    return valueText(value);
  }
}
