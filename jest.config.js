/**
 * The full suite runs ONLY through `pnpm test` (jest-groups: groups of
 * ≤300 tests, ≤2 workers, sequentially). Direct `jest` is for one or two
 * files, and also with --maxWorkers=2.
 */
/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  maxWorkers: 2,
  // The timeout of every test and hook is explicit: specs with network (proxy, h2c, fetch) must not
  // hang longer. forceExit: the jest process exits after the run
  // even with a forgotten socket: an unclosed tunnel once held a run for hours.
  // The leak is visible as the jest warning "did not exit", but it does not hold the queue.
  testTimeout: 10_000,
  forceExit: true,
  clearMocks: true,
  restoreMocks: true,
};
