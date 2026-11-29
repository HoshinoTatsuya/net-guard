import { compileAllowedSchemes } from './compile-allowed-schemes';
import { createGuardedHttpAgent } from './guarded-agent';
import type { AllowedPorts } from './types/allowed-ports.type';

/**
 * A setting value on which JSON.stringify throws (BigInt, a cycle, a throwing
 * toJSON): the "setting is invalid" rejection must stay a rejection with a text, not
 * be replaced by "Do not know how to serialize a BigInt" from the message string.
 */
describe('the list setting rejection text does not throw on a value that cannot be serialized', () => {
  const cyclic = (): unknown => {
    const value: Record<string, unknown> = {};
    value.self = value;
    return value;
  };
  // JSON.stringify throws on a cycle, String() on a value without a prototype: both paths at once.
  const cyclicBare = (): unknown => {
    const value = Object.create(null) as Record<string, unknown>;
    value.self = value;
    return value;
  };

  it.each([
    ['BigInt', (): unknown => BigInt(443), '443'],
    ['cycle', cyclic, '[object Object]'],
    ['cycle without a prototype', cyclicBare, '[object Object]'],
  ])('allowedPorts: %s gives a clear rejection', (_label, make, text) => {
    expect(() => createGuardedHttpAgent({ allowedPorts: make() as AllowedPorts })).toThrow(
      new Error(`allowedPorts must be a non-empty list of ports or 'any', got ${text}`),
    );
  });

  it.each([
    ['BigInt', (): unknown => BigInt(1), '1'],
    ['cycle', cyclic, '[object Object]'],
  ])('allowedSchemes: %s gives a clear rejection', (_label, make, text) => {
    // The public createSafeFetch requires a guarded dispatcher before the schemes, so option parsing is checked directly.
    expect(() => compileAllowedSchemes(make() as readonly string[])).toThrow(
      new Error(`allowedSchemes must be a non-empty list of schemes, got ${text}`),
    );
  });

  it('CONTROL: an ordinary invalid value gives the same text as before (JSON)', () => {
    expect(() => createGuardedHttpAgent({ allowedPorts: [] as unknown as AllowedPorts })).toThrow(
      new Error("allowedPorts must be a non-empty list of ports or 'any', got []"),
    );
  });
});
