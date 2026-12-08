import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * "Allow rules apply on every connect path" as a machine check, not a reading of the diff. Every
 * client that builds a connection guard must take its lookup from `guard.admit()`: a path that kept
 * a guard-wide lookup would silently ignore the rules (it fails closed, but a rule that admits
 * nowhere is a bug nobody reports). The sources are read as text; spec files (this one included,
 * since it quotes the forbidden forms) and test fixtures are not part of the sample.
 */
const SRC = join(__dirname, '..');
const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      return entry === 'testing' || entry === 'architecture' ? [] : sources(path);
    }
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
const FILES = sources(SRC).map((path) => ({ path: relative(SRC, path), text: readFileSync(path, 'utf8') }));

describe('gate: every connect path goes through guard.admit()', () => {
  const guardFiles = FILES.filter(
    (file) => file.path !== 'connection-guard.ts' && file.text.includes('createConnectionGuard('),
  );

  it('the sample did not degenerate', () => {
    expect(FILES.length).toBeGreaterThan(60);
    expect(guardFiles.map((file) => file.path).sort()).toEqual([
      'guarded-agent.ts',
      'guarded-connect.ts',
      'guarded-http2-connect.ts',
      'guarded-proxy-agents.ts',
    ]);
  });

  it('every file that builds a guard admits through it', () => {
    expect(guardFiles.filter((file) => !/\bguard\.admit\(/.test(file.text)).map((file) => file.path)).toEqual(
      [],
    );
  });

  it('no file reads a guard-wide lookup or the removed refuse()', () => {
    const offenders = FILES.filter(
      (file) => file.path !== 'connection-guard.ts' && /\bguard\.(lookup\b(?!s)|refuse\()/.test(file.text),
    );
    expect(offenders.map((file) => file.path)).toEqual([]);
  });

  it('the policy lookup is bound only where a lookup is fixed at build time', () => {
    // The agent-level default (createConnection overrides it per connection) and the undici
    // connector table (one connector per lookup an admission can return).
    expect(
      FILES.filter((file) => file.text.includes('lookups.guarded'))
        .map((file) => file.path)
        .sort(),
    ).toEqual(['guarded-agent.ts', 'guarded-connect.ts']);
  });

  it('every proxy tunnel resolves with the admission lookup', () => {
    const calls = FILES.flatMap((file) =>
      [...file.text.matchAll(/(?<!function )\bconnectViaProxy\(\s*([\w.]+)/g)].map((m) => m[1]),
    );
    expect({ count: calls.length, lookups: [...new Set(calls)] }).toEqual({
      count: 2,
      lookups: ['admission.lookup'],
    });
  });
});
