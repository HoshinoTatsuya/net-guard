import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The code in the README is excerpts from `examples/*.ts`, which `pnpm run typecheck` checks
 * (tsconfig.examples.json) against the package sources. The spec keeps the link: a README `ts` block
 * that is not present verbatim in any example is a red test, not outdated
 * documentation.
 */
const ROOT = join(__dirname, '..');
const EXAMPLES = readdirSync(join(ROOT, 'examples'))
  .filter((name) => name.endsWith('.ts'))
  .map((name) => readFileSync(join(ROOT, 'examples', name), 'utf8'));

describe.each(['README.md', 'README.ru.md'])('%s: code is excerpts from examples/', (readme) => {
  const blocks = [...readFileSync(join(ROOT, readme), 'utf8').matchAll(/```ts\n([\s\S]*?)```/g)].map(
    (match) => match[1] ?? '',
  );

  it('the sample did not degenerate', () => {
    expect(EXAMPLES.length).toBeGreaterThanOrEqual(3);
    expect(blocks.length).toBeGreaterThanOrEqual(5);
  });

  it('every ts block is present verbatim in one of the examples', () => {
    expect(blocks.filter((block) => !EXAMPLES.some((source) => source.includes(block)))).toEqual([]);
  });
});
