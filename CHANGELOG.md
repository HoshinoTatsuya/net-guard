# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); the package uses
[semantic versioning](https://semver.org/) with the pre-1.0 convention that a
minor version may break the API (each such version has a **Migration** section).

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
