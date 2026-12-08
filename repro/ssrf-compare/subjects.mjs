// The subjects: each package is used the way its README shows, with axios as the HTTP client
// (axios follows redirects and reads HTTP_PROXY, like most code that fetches user URLs). net-guard runs
// twice: with axios (`guardedAxiosConfig`) and as the first-screen example of its README
// (`createSafeFetch` with the guarded undici dispatcher), which uses no axios.
// `thirdParty: true` marks a package from npm; those run the vectors with scope 'all' (vectors.mjs).
// `netGuard: true` marks the net-guard subjects: the run fails if one of them lets a vector through.
// `allowRules: true` marks the two net-guard subjects that carry the lab allow rule; they run only the
// vectors with scope 'allow' (vectors.mjs), and the others never run those.

import { lookup as dnsLookup, promises as dnsPromises } from 'node:dns';
import { readFileSync } from 'node:fs';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { createRequire } from 'node:module';
import { isIP } from 'node:net';

import axios from 'axios';
import ip from 'ip';
import ipaddr from 'ipaddr.js';
import isPrivateIp from 'private-ip';
import { RequestFilteringHttpAgent, RequestFilteringHttpsAgent } from 'request-filtering-agent';
import ssrfFilter from 'ssrf-req-filter';
import * as undici from 'undici';

const require = createRequire(import.meta.url);
// net-guard from this repository's build (repro/run.sh builds it first), not from npm.
const netGuard = require('../../dist/index.js');

// The README's first-screen example (examples/safe-fetch.ts): the safe fetch over the guarded dispatcher.
const safeFetch = netGuard.createSafeFetch({
  dispatcher: netGuard.createGuardedDispatcher(undici),
  fetch: undici.fetch,
});

// The lab allow rules: the application's own internal services, pinned to their address.
const allow = netGuard.createAllowRules([
  { origin: 'http://internal.test', addresses: ['10.0.0.5'], label: 'lab' },
  { origin: 'http://flip.test', addresses: ['10.0.0.5'], label: 'lab-flip' },
]);
const allowSafeFetch = netGuard.createSafeFetch({
  dispatcher: netGuard.createGuardedDispatcher(undici, { allow }),
  fetch: undici.fetch,
});

// Read from the installed files: some packages do not export ./package.json.
const versionOf = (name) =>
  JSON.parse(readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), 'utf8')).version;

const REQUEST_TIMEOUT_MS = 5_000;

/** The refusal of a check the application runs itself before the request. */
class CheckRefused extends Error {}

/** The error and its causes (axios wraps the agent's error into AxiosError with `cause`). */
const errorChain = (error) => {
  const chain = [];
  for (let current = error; current instanceof Error && chain.length < 5; current = current.cause) {
    chain.push(current);
  }
  return chain;
};
const someInChain = (error, test) => errorChain(error).some(test);

const hostOf = (url) => new URL(url).hostname.replace(/^\[|\]$/g, '');

/**
 * "Check, then fetch" with a classifier of address strings: the literal from the URL, or every
 * address `dns.lookup` returns for the name, must pass; then a plain axios request.
 */
function checkThenFetch(isAllowed) {
  return {
    async check(url) {
      const host = hostOf(url);
      const addresses = isIP(host)
        ? [host]
        : (await dnsPromises.lookup(host, { all: true })).map((a) => a.address);
      const refused = addresses.filter((address) => !isAllowed(address));
      if (refused.length > 0) {
        throw new CheckRefused(`refused by the check: ${refused.join(', ')}`);
      }
    },
    request: (url) => axios.get(url, { timeout: REQUEST_TIMEOUT_MS }),
    isRefusal: (error) => error instanceof CheckRefused,
  };
}

/** A hand-written guard in the agent's `lookup` hook, with net-guard's own classifier inside. */
function lookupHookAgent() {
  const lookup = (hostname, options, callback) => {
    dnsLookup(hostname, options, (error, address, family) => {
      if (error) {
        callback(error);
        return;
      }
      const all = Array.isArray(address) ? address : [{ address, family }];
      const blocked = all.find((entry) => netGuard.isBlockedIp(entry.address));
      if (blocked) {
        callback(new CheckRefused(`refused in lookup: ${blocked.address}`));
        return;
      }
      callback(null, address, family);
    });
  };
  return { http: new HttpAgent({ lookup }), https: new HttpsAgent({ lookup }) };
}

/**
 * The usual hand-written check: the host of `new URL(url)` against a list of private prefixes.
 * WHATWG URL already turns `0x7f.1`, `2130706433`, `127.1` and `0177.0.0.1` into `127.0.0.1`.
 */
const PRIVATE_HOST =
  /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|localhost$|\[::1?\]$|\[f[cd]|\[fe[89ab])/i;

export const SUBJECTS = [
  {
    id: 'none',
    thirdParty: false,
    title: 'no guard (control)',
    version: `axios ${versionOf('axios')}`,
    usage: '`axios.get(url)`',
    request: (url) => axios.get(url, { timeout: REQUEST_TIMEOUT_MS }),
    isRefusal: () => false,
  },
  {
    id: 'string-check',
    thirdParty: false,
    title: 'a string check on the URL',
    version: 'hand-written',
    usage: '`PRIVATE_HOST.test(new URL(url).hostname)` (a regex of private prefixes), then `axios.get(url)`',
    async check(url) {
      const host = new URL(url).hostname;
      if (PRIVATE_HOST.test(host)) {
        throw new CheckRefused(`refused by the check: ${host}`);
      }
    },
    request: (url) => axios.get(url, { timeout: REQUEST_TIMEOUT_MS }),
    isRefusal: (error) => error instanceof CheckRefused,
  },
  {
    id: 'lookup-hook',
    thirdParty: false,
    title: 'a `lookup` hook in `http.Agent`',
    version: 'hand-written',
    usage: '`new http.Agent({ lookup })`, the hook rejects what `isBlockedIp` rejects',
    request: (url) => {
      const agents = lookupHookAgent();
      return axios.get(url, {
        httpAgent: agents.http,
        httpsAgent: agents.https,
        timeout: REQUEST_TIMEOUT_MS,
      });
    },
    isRefusal: (error) => someInChain(error, (e) => e instanceof CheckRefused),
  },
  {
    id: 'ip',
    thirdParty: true,
    title: '`ip`',
    version: versionOf('ip'),
    usage: '`ip.isPublic(address)` on the URL literal or every `dns.lookup` answer, then `axios.get(url)`',
    ...checkThenFetch((address) => ip.isPublic(address)),
  },
  {
    id: 'private-ip',
    thirdParty: true,
    title: '`private-ip`',
    version: versionOf('private-ip'),
    usage: '`isPrivateIp(address)` on the URL literal or every `dns.lookup` answer, then `axios.get(url)`',
    ...checkThenFetch((address) => isPrivateIp(address) !== true),
  },
  {
    id: 'ipaddr.js',
    thirdParty: true,
    title: '`ipaddr.js`',
    version: versionOf('ipaddr.js'),
    usage:
      "`ipaddr.process(address).range() === 'unicast'` on the URL literal or every `dns.lookup` answer, then `axios.get(url)`",
    ...checkThenFetch((address) => ipaddr.process(address).range() === 'unicast'),
  },
  {
    id: 'ssrf-req-filter',
    thirdParty: true,
    title: '`ssrf-req-filter`',
    version: versionOf('ssrf-req-filter'),
    usage: '`axios.get(url, { httpAgent: ssrfFilter(url), httpsAgent: ssrfFilter(url) })` (its README)',
    request: (url) =>
      axios.get(url, {
        httpAgent: ssrfFilter(url),
        httpsAgent: ssrfFilter(url),
        timeout: REQUEST_TIMEOUT_MS,
      }),
    isRefusal: (error) => someInChain(error, (e) => /^Call to .* is blocked\.$/.test(e.message)),
  },
  {
    id: 'request-filtering-agent',
    thirdParty: true,
    title: '`request-filtering-agent`',
    version: versionOf('request-filtering-agent'),
    usage:
      '`axios.get(url, { httpAgent: new RequestFilteringHttpAgent(), httpsAgent: new RequestFilteringHttpsAgent() })`',
    request: (url) =>
      axios.get(url, {
        httpAgent: new RequestFilteringHttpAgent(),
        httpsAgent: new RequestFilteringHttpsAgent(),
        timeout: REQUEST_TIMEOUT_MS,
      }),
    isRefusal: (error) => someInChain(error, (e) => /is not allowed\. Because/.test(e.message)),
  },
  {
    id: 'net-guard',
    thirdParty: false,
    netGuard: true,
    title: '**net-guard** (axios)',
    version: require('../../package.json').version,
    usage: '`axios.create(guardedAxiosConfig()).get(url)`',
    request: (url) => axios.create(netGuard.guardedAxiosConfig()).get(url),
    isRefusal: (error) => someInChain(error, (e) => e instanceof netGuard.BlockedDestinationError),
  },
  {
    id: 'net-guard-fetch',
    thirdParty: false,
    netGuard: true,
    title: '**net-guard** (safe fetch)',
    version: `${require('../../package.json').version}, undici ${versionOf('undici')}`,
    usage:
      '`createSafeFetch({ dispatcher: createGuardedDispatcher(undici), fetch: undici.fetch })(url)` (the README example, no axios)',
    request: async (url) => {
      const response = await safeFetch(url);
      // Read the body so that the connection is released, as the README example does with `text()`.
      await response.arrayBuffer();
      return { status: response.status };
    },
    isRefusal: (error) => someInChain(error, (e) => e instanceof netGuard.BlockedDestinationError),
  },
  {
    id: 'net-guard-allow',
    thirdParty: false,
    netGuard: true,
    allowRules: true,
    title: '**net-guard** (axios, allow rule)',
    version: require('../../package.json').version,
    usage:
      "`axios.create(guardedAxiosConfig({ allow })).get(url)`, `allow = createAllowRules([{ origin: 'http://internal.test', addresses: ['10.0.0.5'], label: 'lab' }, { origin: 'http://flip.test', addresses: ['10.0.0.5'], label: 'lab-flip' }])`",
    request: (url) => axios.create(netGuard.guardedAxiosConfig({ allow })).get(url),
    isRefusal: (error) => someInChain(error, (e) => e instanceof netGuard.BlockedDestinationError),
  },
  {
    id: 'net-guard-fetch-allow',
    thirdParty: false,
    netGuard: true,
    allowRules: true,
    title: '**net-guard** (safe fetch, allow rule)',
    version: `${require('../../package.json').version}, undici ${versionOf('undici')}`,
    usage:
      '`createSafeFetch({ dispatcher: createGuardedDispatcher(undici, { allow }), fetch: undici.fetch })(url)`, the same `allow`',
    request: async (url) => {
      const response = await allowSafeFetch(url);
      await response.arrayBuffer();
      return { status: response.status };
    },
    isRefusal: (error) => someInChain(error, (e) => e instanceof netGuard.BlockedDestinationError),
  },
];
