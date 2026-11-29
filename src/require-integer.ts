import { valueText } from './value-text';

/** An integer within bounds from the settings; a typo is an exception at creation, not "no ceiling". */
export function requireInteger(name: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}, got ${valueText(value)}`);
  }
  return value;
}
