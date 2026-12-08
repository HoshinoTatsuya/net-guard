import { deepFreeze } from './deep-freeze';
import * as entry0 from './index';

/**
 * Every exported object value is deeply frozen: otherwise any
 * dependency of the consumer could rewrite the package dictionary for the whole process.
 * Set and Map are always a violation (`Object.freeze` does not prevent `add`).
 */
const ENTRIES: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['.', entry0 as Record<string, unknown>],
];

const unfrozen = (value: unknown, path: string, seen: Set<unknown>): string[] => {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return [];
  }
  seen.add(value);
  const own = Object.isFrozen(value) && !(value instanceof Set) && !(value instanceof Map) ? [] : [path];
  return own.concat(...Object.entries(value).map(([key, inner]) => unfrozen(inner, `${path}.${key}`, seen)));
};

describe('exported values are frozen', () => {
  it.each(ENTRIES)('entry %s: dictionaries and arrays, deeply', (_entry, api) => {
    const values = Object.entries(api).filter(([, value]) => typeof value === 'object' && value !== null);
    expect(values.flatMap(([name, value]) => unfrozen(value, name, new Set()))).toEqual([]);
  });

  it('the sample did not degenerate: at least one entry has objects', () => {
    const objects = ENTRIES.flatMap(([, api]) =>
      Object.values(api).filter((value) => typeof value === 'object' && value !== null),
    );
    expect(objects.length).toBeGreaterThanOrEqual(2);
  });

  it('an AllowRules object, its labels and its hidden source are frozen', () => {
    const rules = entry0.createAllowRules([
      { origin: 'http://a.internal', addresses: ['10.0.0.1'], label: 'a' },
      { origin: 'http://10.0.0.5' },
    ]);
    const source = (rules as unknown as Record<symbol, unknown>)[
      Symbol.for('@hoshinotatsuya/net-guard/allow-rules')
    ] as Array<{ addresses?: string[] }>;
    expect([
      unfrozen(rules, 'rules', new Set()),
      Object.isFrozen(source),
      source.every(
        (rule) => Object.isFrozen(rule) && (rule.addresses === undefined || Object.isFrozen(rule.addresses)),
      ),
    ]).toEqual([[], true, true]);
  });

  it('deepFreeze: nested objects and arrays; a regex with g, Set and Map are rejected', () => {
    const value = { list: ['a', { deep: [1] }], nested: { flag: true } };
    deepFreeze(value);
    expect([value, value.list, value.list[1], value.nested].every((item) => Object.isFrozen(item))).toBe(
      true,
    );
    expect(() => deepFreeze({ pattern: /x/g })).toThrow('the g or y flag');
    expect(() => deepFreeze({ names: new Set(['a']) })).toThrow('Set');
    expect(() => deepFreeze({ byName: new Map() })).toThrow('Map');
    expect(() => deepFreeze({ pattern: /x/i })).not.toThrow();
  });
});
