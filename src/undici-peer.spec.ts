import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The package does not import undici (the caller passes the module), but it works with its
 * `Agent`, `buildConnector` and `fetch`, that is, it depends on their shape. Declaring
 * an optional peer is the boundary of the promise: the package manager will warn about
 * a major the package has not checked.
 *
 * The promise must match what was checked: every major of the range is checked by
 * the consumer matrix (`scripts/consumer-matrix.sh`, `UNDICI_VERSIONS`), the lower
 * bound of every major is a checked version, and no checked version
 * falls outside the range. The version list is read from the matrix itself: a duplicate here
 * would drift from it.
 */
const ROOT = join(__dirname, '..');
const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  dependencies?: Record<string, string>;
};
const matrix = readFileSync(join(ROOT, 'scripts', 'consumer-matrix.sh'), 'utf8');

type Version = readonly [number, number, number];

const parseVersion = (text: string): Version => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (match === null) {
    throw new Error(`version "${text}" is not of the M.m.p form`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

/** `^M.m.p || ^M.m.p …` → lower bounds. Any other form is a rejection, not "fits". */
const parseCaretRange = (range: string): Version[] =>
  range.split('||').map((term) => {
    const match = /^\s*\^(\d+\.\d+\.\d+)\s*$/.exec(term);
    if (match?.[1] === undefined) {
      throw new Error(`range part "${term}" is not of the ^M.m.p form: the gate does not parse it`);
    }
    return parseVersion(match[1]);
  });

const compare = (a: Version, b: Version): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

const satisfies = (version: Version, floors: readonly Version[]): boolean =>
  floors.some((floor) => floor[0] === version[0] && compare(version, floor) >= 0);

const testedVersions = (): Version[] => {
  const match = /^UNDICI_VERSIONS=\(([^)]*)\)$/m.exec(matrix);
  if (match?.[1] === undefined) {
    throw new Error('scripts/consumer-matrix.sh has no UNDICI_VERSIONS=(…) line');
  }
  return match[1].trim().split(/\s+/).map(parseVersion);
};

describe('the undici peer matches what the matrix checked', () => {
  const range = manifest.peerDependencies?.['undici'] ?? '';

  it('undici is an optional peer, not a dependency', () => {
    expect(range).not.toBe('');
    expect(manifest.peerDependenciesMeta?.['undici']?.optional).toBe(true);
    expect(manifest.dependencies?.['undici']).toBeUndefined();
  });

  it('the matrix checks at least two majors (the sample did not degenerate)', () => {
    expect(new Set(testedVersions().map((version) => version[0])).size).toBeGreaterThanOrEqual(2);
  });

  it('every checked version is in the range', () => {
    const floors = parseCaretRange(range);
    const outside = testedVersions().filter((version) => !satisfies(version, floors));
    expect(outside.map((version) => version.join('.'))).toEqual([]);
  });

  it('the lower bound of every major of the range is a checked version', () => {
    const tested = testedVersions().map((version) => version.join('.'));
    const untestedFloors = parseCaretRange(range)
      .map((floor) => floor.join('.'))
      .filter((floor) => !tested.includes(floor));
    expect(untestedFloors).toEqual([]);
  });

  it('the range parser does not accept what was not checked: neighbouring majors and versions below the bound', () => {
    const floors = parseCaretRange('^7.10.0 || ^8.0.0');
    expect(satisfies([7, 9, 9], floors)).toBe(false);
    expect(satisfies([6, 99, 0], floors)).toBe(false);
    expect(satisfies([9, 0, 0], floors)).toBe(false);
    expect(satisfies([7, 10, 0], floors)).toBe(true);
    expect(satisfies([8, 12, 4], floors)).toBe(true);
    expect(() => parseCaretRange('>=7')).toThrow('is not of the ^M.m.p form');
    expect(() => parseCaretRange('*')).toThrow('is not of the ^M.m.p form');
  });
});
