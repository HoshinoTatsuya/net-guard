'use strict';
/**
 * Measures whether a hung DNS lookup holds the libuv thread pool, that is, name resolution
 * of the WHOLE process (DB, Redis, cloud), after net-guard has already returned a timeout
 * rejection. Runs on Linux in a container without network (`scripts/bench-dns-docker.sh`),
 * DNS is a server that never answers on 127.0.0.1:53 (`dns-blackhole.cjs`).
 *
 * Each point is a separate process (fresh pool): N lookups through net-guard
 * against the silent DNS with a 1 s timeout, then, once net-guard has already returned the rejections,
 * `dns.lookup('localhost')` (getaddrinfo, /etc/hosts) and a file read. An answer for
 * `localhost` within milliseconds means the pool is free; within seconds means the pool is held by lookups
 * the caller abandoned long ago.
 *
 * Running one point: `node bench/dns-threadpool.cjs point <dist> <resolver> <n>`.
 * Without arguments: the whole grid; `--assert`: failure (exit code 1) if with the current
 * build `localhost` waited longer than the ceiling in at least one point.
 */
const { execFileSync } = require('node:child_process');
const dns = require('node:dns');
const fs = require('node:fs');
const path = require('node:path');

const GUARD_TIMEOUT_MS = 1_000;
/** Pause before the health check: longer than the net-guard timeout, so the caller has already got the rejection. */
const PROBE_AFTER_MS = 1_200;
/** Ceiling for the `localhost` wait in `--assert` mode: a free pool means milliseconds. */
const HEALTHY_CEILING_MS = 500;

function point(dist, resolver, n) {
  const guard = require(path.resolve(dist, 'index.js'));
  const options = { lookupTimeoutMs: GUARD_TIMEOUT_MS };
  if (resolver !== 'legacy') {
    options.resolver = resolver;
  }
  const lookup = guard.createGuardedLookup(options);
  const started = Date.now();
  const outcomes = [];
  for (let i = 0; i < n; i++) {
    lookup(`hung-${i}.example.com`, { all: true }, (error) => {
      outcomes.push({ ms: Date.now() - started, code: error ? error.code : null });
    });
  }
  setTimeout(() => {
    const probe = Date.now();
    let fileMs = null;
    fs.readFile(__filename, () => {
      fileMs = Date.now() - probe;
    });
    dns.lookup('localhost', (error) => {
      const stats = typeof guard.netGuardStats === 'function' ? guard.netGuardStats().systemLookups : null;
      process.stdout.write(
        `${JSON.stringify({
          resolver,
          hung: n,
          healthyLocalhostMs: Date.now() - probe,
          localhostError: error ? error.code : null,
          readFileMs: fileMs,
          guardOutcomes: outcomes,
          systemLookups: stats,
        })}\n`,
      );
      process.exit(0);
    });
  }, PROBE_AFTER_MS);
}

function grid(assert) {
  const builds = [
    ['before', process.env.NET_GUARD_BEFORE_DIST, ['legacy']],
    ['after', path.resolve(__dirname, '..', 'dist'), ['c-ares', 'system']],
  ].filter(([, dist]) => dist && fs.existsSync(path.join(dist, 'index.js')));
  const failures = [];
  for (const [label, dist, resolvers] of builds) {
    for (const resolver of resolvers) {
      for (const n of [0, 1, 2, 4]) {
        const line = execFileSync(process.execPath, [__filename, 'point', dist, resolver, String(n)], {
          encoding: 'utf8',
          timeout: 120_000,
        }).trim();
        const result = JSON.parse(line);
        process.stdout.write(`${label} ${line}\n`);
        if (label === 'after' && result.healthyLocalhostMs > HEALTHY_CEILING_MS) {
          failures.push(`${resolver}, hanging ${n}: localhost ${result.healthyLocalhostMs} ms`);
        }
      }
    }
  }
  if (assert && !builds.some(([label]) => label === 'after')) {
    failures.push('no dist build, nothing to check');
  }
  if (assert && failures.length > 0) {
    process.stderr.write(`process DNS delayed by hung lookups:\n  ${failures.join('\n  ')}\n`);
    process.exit(1);
  }
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === 'point') {
  const [dist, resolver, n] = rest;
  point(dist, resolver, Number(n));
} else {
  grid(process.argv.includes('--assert'));
}
