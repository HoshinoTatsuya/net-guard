'use strict';
/**
 * Measures the cost of the checks. Run: `pnpm build && node bench/capacity.cjs`.
 * No network needed: the resolver is a stub, only the check itself is measured.
 *
 * The main question is what a call WITH SETTINGS costs: the functions without
 * a pre-built object (`isBlockedIp`, `nonPublicHostReason`,
 * `nonPublicResolvedReason`) parse the policy on every call.
 *
 * Every measurement runs `NET_GUARD_BENCH_ROUNDS` times (default 5) and prints the median and the
 * range, because one pass on a laptop varies by tens of percent. The guarded `lookup` and its
 * baseline (the same stub resolver without the check) run interleaved in each round, and the
 * difference is taken per round: a difference of two medians would mix the noise of two runs.
 *
 * Not measured: the DNS query itself. With the default c-ares resolver every new connection to a
 * name sends A and AAAA queries to the configured servers, past the getaddrinfo/nscd cache; that
 * cost depends on the network and the DNS server, not on this package, and is milliseconds, not
 * microseconds, unless the server answers from its cache.
 */
const { performance } = require('node:perf_hooks');
const {
  createGuardedLookup,
  isBlockedIp,
  nonPublicHostReason,
  nonPublicResolvedReason,
} = require('../dist/index.js');

const ROUNDS = Number(process.env.NET_GUARD_BENCH_ROUNDS ?? 5);
if (!Number.isInteger(ROUNDS) || ROUNDS < 1) {
  throw new Error(`NET_GUARD_BENCH_ROUNDS must be a positive integer, got ${process.env.NET_GUARD_BENCH_ROUNDS}`);
}

const EXTRA = {
  extraBlockedNameSuffixes: ['corp.example', 'internal.example'],
  extraBlockedSubnets: ['198.51.100.0/24', '2001:db8:1::/48'],
};
const ADDRESSES = ['8.8.8.8', '10.1.2.3', '2a00:1450:4010:c05::71', '::ffff:127.0.0.1', '64:ff9b::a00:1'];
const HOSTS = ['example.com', 'api.service.corp.example', '127.0.0.1:8080', 'xn--e1afmkfd.xn--p1ai', '[::1]'];

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const summary = (label, microseconds) => {
  const low = Math.min(...microseconds);
  const high = Math.max(...microseconds);
  console.log(
    `${label}: median ${median(microseconds).toFixed(2)} µs/op (${low.toFixed(2)}-${high.toFixed(2)} over ${microseconds.length} rounds; ` +
      `${Math.round(1e6 / median(microseconds)).toLocaleString('en-US')} ops/s)`,
  );
};

/** µs per call of one synchronous pass, after a warm-up. */
function syncPass(iterations, body) {
  for (let i = 0; i < Math.min(10_000, iterations); i++) {
    body(i);
  }
  const started = performance.now();
  for (let i = 0; i < iterations; i++) {
    body(i);
  }
  return ((performance.now() - started) * 1000) / iterations;
}

/** µs per call of one asynchronous pass (each call awaited), after a warm-up. */
async function asyncPass(iterations, body) {
  for (let i = 0; i < 1_000; i++) {
    await body(i);
  }
  const started = performance.now();
  for (let i = 0; i < iterations; i++) {
    await body(i);
  }
  return ((performance.now() - started) * 1000) / iterations;
}

function syncRounds(label, iterations, body) {
  const values = [];
  for (let round = 0; round < ROUNDS; round++) {
    values.push(syncPass(iterations, body));
  }
  summary(label, values);
}

async function asyncRounds(label, iterations, body) {
  const values = [];
  for (let round = 0; round < ROUNDS; round++) {
    values.push(await asyncPass(iterations, body));
  }
  summary(label, values);
}

async function main() {
  console.log(`## Node.js ${process.versions.node}, ${ROUNDS} rounds per measurement`);
  console.log('## address');
  syncRounds('isBlockedIp, built-in policy', 2_000_000, (i) => isBlockedIp(ADDRESSES[i % 5]));
  syncRounds('isBlockedIp, with extra subnets and zones', 300_000, (i) => isBlockedIp(ADDRESSES[i % 5], EXTRA));

  console.log('## name');
  syncRounds('nonPublicHostReason, built-in', 1_000_000, (i) => nonPublicHostReason(HOSTS[i % 5]));
  syncRounds('nonPublicHostReason, with extra subnets and zones', 300_000, (i) =>
    nonPublicHostReason(HOSTS[i % 5], EXTRA),
  );

  console.log('## name + DNS (stub resolver, 3 addresses)');
  const lookup = async () => [{ address: '93.184.216.34' }, { address: '2606:2800:220:1::1' }, { address: '1.1.1.1' }];
  await asyncRounds('nonPublicResolvedReason, built-in', 200_000, () =>
    nonPublicResolvedReason('example.com', lookup),
  );
  await asyncRounds('nonPublicResolvedReason, with extra settings', 200_000, () =>
    nonPublicResolvedReason('example.com', lookup, EXTRA),
  );

  console.log('## agent lookup (on every NEW connection; policy parsed once)');
  const resolve = (_host, _options, callback) =>
    setImmediate(() => callback(null, [{ address: '93.184.216.34', family: 4 }]));
  const guarded = createGuardedLookup({ ...EXTRA, resolve });
  const guardedCall = () =>
    new Promise((done, fail) => guarded('example.com', { all: true }, (error) => (error ? fail(error) : done())));
  const baselineCall = () => new Promise((done) => resolve('example.com', { all: true }, () => done()));
  const guardedValues = [];
  const baselineValues = [];
  const differences = [];
  for (let round = 0; round < ROUNDS; round++) {
    const withCheck = await asyncPass(200_000, guardedCall);
    const without = await asyncPass(200_000, baselineCall);
    guardedValues.push(withCheck);
    baselineValues.push(without);
    differences.push(withCheck - without);
  }
  summary('createGuardedLookup, with extra settings', guardedValues);
  summary('the same resolver without the check (baseline)', baselineValues);
  const low = Math.min(...differences);
  const high = Math.max(...differences);
  console.log(
    `the check per new connection (guarded - baseline, per round): median ${median(differences).toFixed(2)} µs ` +
      `(${low.toFixed(2)}-${high.toFixed(2)}; rounds: ${differences.map((d) => d.toFixed(2)).join(', ')})`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
