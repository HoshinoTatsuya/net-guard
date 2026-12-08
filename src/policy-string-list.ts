import { shownValue } from './shown-value';
import { valueText } from './value-text';

/**
 * A list setting of the policy (`extraBlockedSubnets`, `extraBlockedNameSuffixes`,
 * `extraNat64Prefixes`) as an array of strings; a value that came around the types is an exception
 * naming the setting and the entry, not a TypeError from `trim()` deep inside, and a string is not
 * taken for a list of its characters. Not set is an empty list.
 */
export function policyStringList(name: string, value: unknown): readonly string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${name} must be a list of strings, got ${shownValue(value)}`);
  }
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== 'string') {
      throw new Error(`${name}[${index}] must be a string, got ${valueText(entry)}`);
    }
  }
  return value as readonly string[];
}
