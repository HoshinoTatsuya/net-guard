# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); the package uses
[semantic versioning](https://semver.org/) with the pre-1.0 convention that a
minor version may break the API (each such version has a **Migration** section).

## [0.10.0] - 2026-12-08

### Fixed
- **Node's agent proxy setting no longer bypasses the guard.** `createGuardedHttpAgent`, `createGuardedHttpsAgent`, `createGuardedAgents` and `createGuardedProxyAgents` passed every `http.Agent` option except `lookup` to Node, including `proxyEnv` (Node 24.5+). With it, Node sends the request to the proxy with the target as a string: the guard checked the target's literal form, but a name was never resolved by the guarded `lookup`, so a name resolving to `127.0.0.1` reached the proxy and got `HTTP 200`. These factories now throw when `proxyEnv` is set, naming `createGuardedProxyAgents` as the way to use a proxy; a second check refuses an agent on which Node has configured a proxy by any setting (the `kProxyConfig` symbol), so a proxy setting a later Node adds is caught too. `proxyEnv` is also removed from the option types.

### Changed (breaking)
- `resolver: 'system'`: a lookup that waited in the package's queue until `lookupTimeoutMs` and never got a `getaddrinfo` slot now fails with `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` and a message that says it never started, how long it waited and how many lookups hold the cap, instead of `ETIMEOUT` ("resolver did not answer"), which blamed the DNS of a name that was never asked. A lookup that did reach `getaddrinfo` still fails with `ETIMEOUT`. `nonPublicResolvedReason` gives the same text in its reason.
- `ResolveAllAddresses`: the cancel function a resolver returns may return an `Error`; the guarded lookup and `nonPublicResolvedReason` use it instead of the generic timeout error. A cancel that returns nothing works as before.

### Migration
- Code that passes `proxyEnv` to a net-guard agent gets an exception at creation: use `createGuardedProxyAgents({ proxy })`, which checks the target and sends `CONNECT` to the checked address.
- Code that matches `ETIMEOUT` to detect a slow system resolver should also match `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` (`NET_GUARD_ERROR_CODE.systemLookupBusy`).

### Documentation
- "Why not X?": a table of other packages for the same job that the harness does not run (`guarded-fetch`, `@atproto-labs/fetch-node`, `ssrf-guard`, `@microsoft/antissrf`, Aikido Zen, Smokescreen and network rules), with what each covers and where it is ahead of net-guard, from their READMEs and npm metadata.
- "Resolver choice" and "Guarantees and limits": `resolver: 'system'` serialises net-guard's own lookups; one name whose DNS never answers delays every other guarded lookup until `getaddrinfo` gives up, with a measurement (the `neighbour` rows). Use it only for names you control, or raise `UV_THREADPOOL_SIZE`.
- "Guarantees and limits": no allow rules (and which packages have them), custom credential headers cross origins unless listed in `sensitiveHeaders`, the agents refuse `proxyEnv`, and the package's maturity.
- "Performance": c-ares sends its queries to the servers in `resolv.conf`, bypassing nscd; a caching stub still caches them (previously "past the `getaddrinfo` cache").
- `SECURITY.md`: how to report a vulnerability privately; README links it.

### Development
- `repro/ssrf-compare`: net-guard runs twice, with axios (`guardedAxiosConfig`) and as the README example (`createSafeFetch` over the guarded undici dispatcher, undici 7.10.0 pinned in `repro/package.json`); the run fails if either lets a vector through, and refuses to run without a net-guard subject (exit code 64). The last line says why the proxy row is blocked for both.
- `bench/dns-threadpool.cjs`: `neighbour` rows, a legitimate name looked up through the same guarded lookup while a silent name is pending and after its caller timed out; `--assert` fails if the c-ares neighbour lookups do not answer. `bench/dns-blackhole.cjs` answers that one name.

### Tests
- `src/node-proxy-options.spec.ts`: each line of the `proxyEnv` refusal on its own (the option list, the configured-proxy symbol), the four factories, `proxyEnv: undefined` accepted, and a canary that a plain `http.Agent` with `proxyEnv` carries the symbol exactly on the Node versions that support it. Mutations, counted by failed tests: the option list emptied, 5 failed (the factories still threw through the second line, with its own message); the symbol check disabled, 1 failed; both, 6 failed.
- `src/dns-resolver.spec.ts`: a queued system lookup that times out fails with the busy code and its message while the one in flight stays `ETIMEOUT`; `nonPublicResolvedReason` gives the same reason. Mutations: the queue's cancel returns nothing, 3 failed; the guarded lookup ignores the cancel's error, 2 failed; `resolveWithin` ignores it, 1 failed.

## [0.9.2] - 2026-12-07

No changes to the code or the API; documentation, tests, benchmarks and reproductions only.

### Documentation
- `BlockedDestinationError`: the message and `reason` name the DNS answer (`name "x" resolves to the non-public address 10.1.2.3`). The README now says not to return them to whoever supplied the URL (that tells the requester what the internal DNS answers) and to log them instead (`onBlocked`, or `stage`, `hostname`, `address`).
- `CONNECT` proxies: the proxy receives the checked IP, not the name, so proxy rules matched against the host name in the request do not match these tunnels, and the application must resolve external names itself (in a network where only the proxy can, the guarded lookup fails and the request is refused). Added to the proxy section and to "Guarantees and limits".
- `guardedAxiosConfig`: `proxy: false` is described as a configuration choice; where the egress proxy is the SSRF control, it routes around that proxy, and `createGuardedProxyAgents` is the option to use.
- Node's built-in `fetch`: `fetch(url, { dispatcher })` and `createSafeFetch({ dispatcher })` without `fetch` work with the guarded dispatcher. The dispatcher still comes from the `undici` package, and the built-in `fetch` accepts an `Agent` only from the undici major bundled with Node or an older one: Node 24 (undici 7 inside) refuses any undici 8 `Agent` with `UND_ERR_INVALID_ARG`; Node 26 (undici 8 inside) takes both. Install line, requirements and compatibility updated.
- "Guarantees and limits" lists what is not covered unless wired: the global `fetch` without a dispatcher, `http.globalAgent`, Node's built-in proxy support for the global agent (`NODE_USE_ENV_PROXY`), `tls.connect`, libraries with their own sockets, child processes.
- "What counts as non-public": an AWS NAT gateway translates `64:ff9b::/96` to IPv4 services in the same or a connected VPC, so NAT64 addresses are judged by the embedded IPv4 (`64:ff9b::a00:5` is refused like `10.0.0.5`).
- The `isBlockedIp` oracle is described precisely: a `node:net` `BlockList` built from the same subnet lists checks the matcher, not the choice of subnets.
- "Why not X?": the comparison is also counted by condition (the four IPv4 spellings are one literal after `new URL()`): string check 3 of 4, `lookup` hook 2, `ip`/`private-ip`/`ipaddr.js` 2 each, the agents 0. The second table says it is not a comparison with the third-party packages. The `HTTP_PROXY` row has a name as its target (see Development), so the string check now reaches the internal server there too, and net-guard's result on it is described as the effect of `proxy: false`.
- DNS starvation table: a baseline column (a plain `dns.lookup` behind the same 1 s timeout) and three runs on 0.9.2: with 2 and 4 hung lookups the unrelated `dns.lookup('localhost')` took 3808-3811 ms and 8820-8830 ms on the baseline, 9-11 ms with c-ares and 4-6 ms with `resolver: 'system'`.
- Performance table: three runs of five rounds on Node.js 24.22.1 (Apple M4), medians with ranges; the guarded `lookup` costs 1.62 µs over the stub resolver (1.38-1.88 over 15 rounds). The DNS query itself is named as not measured.

### Tests
- `src/global-fetch.spec.ts`: Node's built-in `fetch` with a guarded dispatcher from the `undici` package refuses the literal `127.0.0.1` in the connector and a name resolving to `127.0.0.1` in the guarded lookup, with no request at the server; `createSafeFetch` without `fetch` uses the built-in one, fetches an allowed name and refuses its redirect to `169.254.169.254` with `BlockedDestinationError`. Mutations, each red by one failed test: the connector's refusal disabled, the guarded lookup's answer check disabled, the safe fetch's check skipped after the first URL.
- Consumer matrix: the built-in `fetch` with the consumer's dispatcher, where Node accepts it (same or older undici major), and the `UND_ERR_INVALID_ARG` refusal where it does not, both asserted.

### Development
- `repro/ssrf-compare`: every vector has a `kind` (`literal`, `name`, `rebinding`, `redirect`, `proxy`), a vector without a known kind stops the run (exit code 64), and each table is followed by the same results by condition. The `HTTP_PROXY` vector targets `metadata.attacker.test` (resolving to `169.254.169.254`) instead of the literal, so the row is about the proxy. The last line counts the proxy row separately: `net-guard blocks all 10 URL vectors, and the proxy row because guardedAxiosConfig sets proxy: false (a configuration choice)`. `repro/README.md` shows the output of a run on 0.9.2.
- `bench/dns-threadpool.cjs`: a `baseline` row set (plain `dns.lookup` with a 1 s timeout), which needs no build and always runs.
- `bench/capacity.cjs`: every measurement runs `NET_GUARD_BENCH_ROUNDS` times (default 5) and prints the median and range; the guarded lookup and its baseline run interleaved, and the difference is taken per round.

## [0.9.1] - 2026-12-07

No changes to the code or the API; documentation only.

### Documentation
- The DNS starvation table in "Resolver choice" no longer compares with 0.5.0, which was never published, so its "before" column could not be reproduced. It now shows the run of `scripts/bench-dns-docker.sh` on 0.9.0 (2026-12-07, `node:24.11.0-alpine` instead of the script's default `node:24-bookworm-slim`, which was not available locally): with 0, 1, 2 and 4 lookups hung on a silent DNS server, an unrelated `dns.lookup('localhost')` took 10-11 ms with c-ares and 6-12 ms with `resolver: 'system'`; every hung lookup got `ETIMEOUT` after about 1 s.
- Proxies: with a proxy, the connection the application makes is the one to the proxy, and the request to the target is made by the proxy, so restricting destinations behind a proxy is the proxy's job (egress rules) or the application checks the target before handing the request over. `proxy: false` in `guardedAxiosConfig` is described as fitting only applications that do not need a proxy, with a pointer to `createGuardedProxyAgents` for those that do. The `HTTP_PROXY` row of the comparison now has this explanation next to it.
- `repro/README.md`: the expected output shows net-guard 0.9.1; `sh repro/run.sh` was run again on 2026-12-07 on this version and printed the same tables apart from the version cells.

## [0.9.0] - 2026-12-07

No changes to the code or the API; documentation and reproductions only.

### Documentation
- "Why not X?" now gives measured results instead of quoting the other packages' READMEs, measured on 2026-12-07 with axios 1.21.1 on Node.js 24.11.0. A vector x package table (`0x7f.1`, `2130706433`, `127.1`, `0177.0.0.1`, a name resolving to `127.0.0.1`, DNS rebinding, a redirect to `169.254.169.254`, an address literal that skips `lookup`) for a string check, a `lookup` hook, `ip` 2.0.1, `private-ip` 3.0.2, `ipaddr.js` 2.5.0, `ssrf-req-filter` 1.1.1, `request-filtering-agent` 3.3.1 and net-guard; a second table (`[::ffff:127.0.0.1]`, NAT64, axios reading `HTTP_PROXY`) for the hand-written approaches and net-guard only. Advisory links are kept.
- A "Reproduce it yourself" section links to `repro/README.md`. "Guarantees and limits": real axios is now exercised by the reproduction (not by the unit tests); real got is still not verified.

### Development
- `repro/` (not in the npm package): `sh repro/run.sh` builds the package and runs `repro/ssrf-compare` in a container without network; the third-party packages are pinned in `repro/package.json`, installed only inside `repro/` without install scripts. The script exits non-zero if net-guard lets a vector through, if a vector does not reach the internal server without a guard, or if a vector has no `scope` (which subjects it runs against). A CI job `repro` runs it; `pnpm run lint` covers `repro/ssrf-compare`.

## [0.8.0] - 2026-11-29

### Changed (breaking)
- All messages, log lines, error texts, refusal reasons, comments and test names are now in English (for example `address 127.0.0.1 is not public` instead of the former Russian text). This is breaking for anyone matching message text; codes (`code`, `stage`), constants and the `null`/non-`null` contract are unchanged, so match those instead.

### Documentation
- README first screen: the problem in one sentence, install, a 12-line example (`examples/safe-fetch.ts`, type-checked like the others), a "Why not X?" table comparing string checks, `ip` / `private-ip`, check-then-fetch with `ipaddr.js`, a `lookup`-only agent, `request-filtering-agent` and `ssrf-req-filter` (each cell sourced from their README, a linked advisory or this repo's tests), and a short list of what the package does. The reference material follows below with a contents list; the Russian-only details (DNS starvation table, capacity table, metadata catalog notes) are now in the English README too, and `README.ru.md` mirrors `README.md`.

## [0.7.2] - 2026-11-21

First public release as `@hoshinotatsuya/net-guard`, MIT; documentation in English and Russian; no functional changes.

### Changed
- The process-wide state key follows the new package name: `Symbol.for('@hoshinotatsuya/net-guard.state.v1')`. Copies of the package older than 0.7.2 in the same process no longer share the system-lookup counter with this one.
- README examples live in `examples/` and are type-checked by `pnpm run typecheck`; a test keeps the README snippets identical to them. Test fixtures use synthetic host names and private addresses.
- Development tooling: `@hoshinotatsuya/arch-gates` ^0.12.2, `@hoshinotatsuya/jest-groups` ^0.7.2. CI moved to GitHub Actions; releases are published from version tags with npm provenance.

## [0.7.1] - 2026-11-21

### Fixed
- Building a refusal text never throws on a value without a prototype or with a throwing `toString` / `Symbol.toPrimitive`: an `onBlocked` hook throwing such a value, a resolver rejecting with one, `nonPublicUrlReason` on such a target, a connection port outside `allowedPorts`, and typos in settings now give the usual refusal and text (the value shown by its object tag) instead of a `TypeError`.
- A settings list that cannot be serialised (`allowedPorts: 443n`, a cycle, a throwing `toJSON`) is shown as text in the error instead of failing with "Do not know how to serialize a BigInt".

## [0.7.0] - 2026-11-17

An external audit: 17 claims checked by running them against the code, nine fixed; an SSRF bypass battery (decimal/octal/hex addresses, IPv4-mapped and IPv4-compatible IPv6, NAT64 and local NAT64, 6to4, Teredo, `localhost.`, percent-encoding and full-width digits, cloud metadata, DNS rebinding, mixed DNS answers with happy eyeballs, unavailable DNS) ran in a network-less container on Node 24 and 26 through the `node:http` agent, the safe fetch on undici, axios and http2: no request reached the loopback server.

### Changed (breaking)
- `resolver: 'system'`: above the cap a lookup **waits** for a slot (in the package's queue, not in the libuv pool) instead of failing immediately; `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` only when more than 1024 are waiting. `netGuardStats().systemLookups.waiting`.
- c-ares honours the process's address order (`--dns-result-order`, `dns.setDefaultResultOrder`) and `ADDRCONFIG`: a family is queried only if the machine has a non-loopback address of it.
- Safe fetch: responses without a body (204, 205, 304, HEAD) are handled before the `content-length` check; a redirect to such a response reports `redirected` and the final `url`; `host` does not go to another origin; new option `sensitiveHeaders`; 307/308 with a stream body fail with a clear `TypeError`; an implementation that hides redirects (`opaqueredirect`) is a `TypeError`; the timeout timer no longer keeps the process alive.

### Fixed
- Proxy: a byte after the `CONNECT` response header hung the process in a synchronous loop.
- Proxy: if the proxy refuses the tunnel to the first address, the next address of the same checked answer is tried.
- `createGuardedProxyAgents`: `createConnection` without a callback now throws instead of opening an orphan tunnel.
- The tunnel socket is handed to the agent synchronously (an early error could crash the process on Node 24.11).

### Migration
- If you treated `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` as "retry later": the lookup now waits up to `lookupTimeoutMs` itself; a hung `getaddrinfo` gives `ETIMEOUT`.
- Put your own credential headers into `sensitiveHeaders`.

## [0.6.1] - 2026-11-17

### Added
- `undici` is an optional peer `^7.10.0 || ^8.0.0`; a consumer matrix checks the packed tarball with undici 7.10.0, latest 7, 8.0.0 and latest 8 on TypeScript 6 and 7.

### Fixed
- `createSafeFetch({ fetch: undici.fetch })` compiles: `FetchLike` returns a structural `FetchResponseLike` instead of the global `Response`.

## [0.6.0] - 2026-11-15

### Added
- c-ares resolver by default (`resolver: 'c-ares'`): no libuv thread, a timeout cancels the query. `resolver: 'system'` with a process-wide cap on concurrent `getaddrinfo` calls. Measured: with 0.5.0, two hung lookups delayed the process's own DNS by 8.8 s, four by 18.8 s; with c-ares 11–12 ms.
- `createSafeFetch` — every redirect checked, caps on redirects, body size and total time, credentials not sent to another origin.
- `createGuardedDispatcher` (undici), `guardedAxiosConfig`, `guardedGotOptions`, `createGuardedHttp2Connect`, `createGuardedProxyAgents` and `proxy` for the undici connector (`CONNECT` to the checked address literal).
- `allowedPorts` (default 80 and 443) and `allowedSchemes`; `nonPublicUrlReason`.
- `CLOUD_METADATA_ENDPOINTS`; Azure WireServer `168.63.129.16/32` and `metadata.tencentyun.com` added to the built-in policy.
- `onBlocked` audit hook, `netGuardStats()`, `BlockedDestinationError.stage`.

### Fixed
- A synchronous resolver exception left a timer and called the callback twice.
- The normalised name (lower case, punycode) is passed to the resolver, not the raw string; address literals never reach the resolver.
- `socketPath` in the undici connector options is rejected.

### Migration
- A target port other than 80/443 is now refused: set `allowedPorts: [443, 8443]` or `'any'`.
- Names from `/etc/hosts`, nsswitch or `search` domains are not seen by c-ares: use `resolver: 'system'` or your own `resolve`.
- `nonPublicResolvedReason(host, lookup?, options?)` defaults to c-ares; `createGuardedHttp2Connect` throws on a forbidden host form.

## [0.5.0] - 2026-11-15

### Changed (breaking)
- `exports` map: files under `dist/*` outside the declared entry points are not importable.
- Exported dictionaries are deep-frozen.

## [0.4.0] - 2026-11-15

### Added
- `createGuardedConnect(buildConnector)` — an undici connector that checks the host of every connection, including after redirects to address literals.
- `createGuardedAgents()` → `{ http, https }`.
- `extraNat64Prefixes`; `lookupTimeoutMs` (10 s) for the guarded lookup and `nonPublicResolvedReason`.

### Changed (breaking)
- IPv6 outside global unicast `2000::/3` is non-public (unallocated space used to pass as public).
- The built-in lists are frozen.
- An organisation-specific internal zone was removed from the built-in name list: the built-in list covers only generic zones.

### Migration
- Add your internal zone with `extraBlockedNameSuffixes: ['your-zone']`.

## [0.3.0] - 2026-11-14

### Added
- `createGuardedHttpAgent` / `createGuardedHttpsAgent`: `new http.Agent({ lookup: guardedLookup })` does not protect against address literals; the agents check literals in `createConnection` and refuse `socketPath`.
- `allowPort: false` refuses a port in any form, including `[IPv6]:port`.

### Changed (breaking)
- A subnet with garbage (`10.0.0.0/8/extra`, `10.0.0.0/`, `/0x8`) throws instead of being read loosely.

## [0.2.0] - 2026-11-14

### Added
- `guardedLookup` / `createGuardedLookup` — `dns.lookup`-shaped, refuses if any address is non-public.
- `extraBlockedSubnets`, `extraBlockedNameSuffixes` on top of the built-in lists; IPv6 zones; `allowPort: true`; bare IPv6 in `nonPublicResolvedReason`.

## [0.1.2] - 2026-11-14

### Fixed
- An IPv4 octet with a leading zero (`012.0.0.1`) is unparseable and therefore refused (libcurl reads it as octal).

## [0.1.1] - 2026-11-10

### Fixed
- `3fff::/20` (documentation, RFC 9637) and `5f00::/16` (SRv6 SIDs, RFC 9602) are blocked.

## [0.1.0] - 2026-11-10

First version: `isBlockedIp`, `nonPublicHostReason`, `nonPublicResolvedReason`.
