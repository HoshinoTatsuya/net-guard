# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); the package uses
[semantic versioning](https://semver.org/) with the pre-1.0 convention that a
minor version may break the API (each such version has a **Migration** section).

## [0.12.0] - 2026-12-14

### Added
- `installProcessGuard(undici, options?)`: puts the guard in front of the clients that take a process-wide default (Node's built-in `fetch` and `undici.fetch` without a `dispatcher`, `http`/`https` requests without an agent) and proves it with one probe per client to a target the policy always refuses (`0.0.0.1`–`0.0.0.4`). If any client is not refused by the guard, everything is put back and the promise rejects with the new code `ERR_NET_GUARD_PROCESS_GUARD_UNVERIFIED`. `restore()` puts back the previous global dispatcher slots and agents. Types `ProcessGuard`, `ProcessUndiciModule`.
- Why it is needed: `undici.setGlobalDispatcher(createGuardedDispatcher(undici))` alone is not enough. Node 24.22.1 reads the first global dispatcher slot, Node 26.13.1 the second; the undici package 7.10.0 writes only the first (Node 26's built-in `fetch` stayed unguarded, without an error) and 8.0.0 only the second (Node 24's stayed unguarded). `installProcessGuard` fills both, also in the realm the built-in `fetch` comes from (the main realm under Jest).
- Consumer matrix: the process-wide guard on every tested undici (7.10.0, 7.30.2, 8.0.0, 8.12.4); green on Node 24.22.1 and 26.13.1.

### Documentation
- README: "The whole process"; the `setGlobalDispatcher` and "only the clients you wire it into" notes point to it.

## [0.11.4] - 2026-12-14

### Documentation
- README and JSDoc: the ceilings of `createGuardedAxios` (`maxRedirects`, `maxContentLength`/`maxBodyLength`, `timeout`) and `createGuardedGot` (`maxRedirects`, `timeout.request`) are described as what they are: defaults from `options`, which `config` (axios) or a request may change. They were listed as fixed. The address of every connection is checked either way.
- README: the default resolver sends `localhost` to the DNS server like any other name; the note that c-ares answers it itself was wrong (the answer came from the machine's DNS server). For loopback use a literal origin. The resolver limits now name the queries (`resolve4`/`resolve6`) instead of "c-ares".
- README: a guarded dispatcher set process-wide with `undici.setGlobalDispatcher` is named as not supported: on Node 26.13.1 the built-in `fetch` ignored one set from undici 7.10.0 and connected without the check and without an error.
- README: request headers are not filtered by the guard (limits); the `guarded-fetch` row names its c-ares DNS and its request header sanitization and describes `trustedOrigins` by its README; `@atproto-labs/fetch-node` 0.6.1; one cell of the comparison table shortened.
- README: a check in front of a proxy is described precisely (the proxy gets the checked address, not the name); on the proxy row the hand-written hook is not called at all (the proxy is a literal); DNS rebinding in the "check, then fetch" row no longer assumes a second lookup (the client may reuse a keep-alive connection).
- README.ru.md: name resolution and allow rules no longer share one Russian word.

### Harness
- `repro/ssrf-compare`: every attempt starts without pooled connections. Node's global agents keep sockets alive, so a subject without an agent of its own could reuse a socket an earlier subject opened for the same name. The run of 2026-12-14 on 0.11.4 gave the same cells as the runs of 2026-12-07 and 2026-12-08; `repro/README.md` shows it.

## [0.11.3] - 2026-12-14

### Documentation
- README: the note before the table of the three vectors the harness runs only for net-guard and the hand-written approaches now says the same thing about every third-party package (the table is not a comparison and says nothing about any of them), instead of naming one package. No code change.

## [0.11.2] - 2026-12-14

### Documentation
- README: "Resolver choice" and "Performance" re-measured on net-guard 0.11.1 (DNS starvation on 2026-12-14, capacity on 2026-12-13, both with other work on the machine; the 0.10.0 numbers are kept in one sentence for comparison). The picture is the same: the baseline waits 3.8 s and 8.8 s at 2 and 4 hung lookups, net-guard stays in milliseconds; `isBlockedIp` ≈ 1.0 µs, `nonPublicHostReason` ≈ 0.6 µs. No code change.

## [0.11.1] - 2026-12-13

### Documentation
- README: the exact list of headers `guarded-fetch` 0.3.0 keeps on a cross-origin redirect (`Accept`, `Accept-Encoding`, `Accept-Language`, `Content-Type`, `Content-Language`, `Content-Encoding`, `User-Agent`), and the measurement environment named correctly: Docker Desktop 4.99.0 with Docker Engine 29.9.3. No code change.

## [0.11.0] - 2026-12-08

### Added
- **Exact allow rules.** `createAllowRules([{ origin, addresses?, label? }])` returns a frozen `AllowRules` object; pass it as `allow` to `createGuardedHttpAgent`, `createGuardedHttpsAgent`, `createGuardedAgents`, `createGuardedAxios`, `createGuardedGot`, `createGuardedConnect`, `createGuardedDispatcher`, `createGuardedHttp2Connect` and `createGuardedProxyAgents`. A rule is a pair: the requested origin (`http:` or `https:`, one canonical host, one port) AND, for a name, the IPs or CIDRs every address of the DNS answer must lie in. Both sides are checked at connect time on the answer the socket uses: another name pointed at an allowed address is decided by the policy as before, and the allowed name pointed elsewhere is refused with the new stage `rule-address`, with no fallback to the built-in policy. A literal origin (`http://10.0.0.5:8080`) takes no addresses. A matched rule admits its port even outside `allowedPorts`; all other traffic is decided exactly as without rules. With a proxy, rules apply to the tunnel target, never to the proxy.
- `createSafeFetch` takes the rules from its dispatcher (`createGuardedDispatcher` records them under a `Symbol.for` key), so the URL check and the connector admit the same origins; every redirect hop is re-checked with the rules, and sensitive headers are still dropped between two allowed origins.
- `AllowRules.match(url)`: the requested side of a URL, without DNS: the label of the rule naming its origin, or `null`.
- `onAllowedByRule(event)` audit hook: `{ rule, scheme, target, port, address, via }`, once per admitted connection; an exception in it becomes the process warning `NET_GUARD_ON_ALLOWED_FAILED` and does not change the decision. `netGuardStats().allowed`: admissions by rule label.
- `BlockedDestinationError.rule` and `BlockedEvent.rule`: the rule involved in a refusal, for `rule-address` and for a near miss (a rule names the same host with another scheme or port; the reason then ends with `; allow rule "<label>" names another scheme or port`).
- Types: `AllowRule`, `AllowRules`, `AllowedEvent`, `OnAllowedByRule`.
- Construction errors, each naming the rule by index and label: an unknown key, a malformed origin (another scheme, userinfo, a path, query or fragment, `*`, a zone, a non-canonical, IPv4-mapped or NAT64 literal), a name without `addresses`, a literal with them, prefix length 0, host bits set, a range containing an unspecified, broadcast, multicast or IPv6 link-local address, an IPv4-mapped or NAT64 range, a range containing a `CLOUD_METADATA_ENDPOINTS` address without being exactly it, a duplicate origin (`https://h` and `https://h:443` are one) or label, a label that is empty, longer than 64 characters or has control characters. At guard creation: `allow` that is not an `AllowRules` object (a raw array included), a rule overlapping the same client's `extraBlockedSubnets`, a rule name inside its `extraBlockedNameSuffixes`, a rule address inside its `extraNat64Prefixes`. In `createSafeFetch`: a rule scheme outside `allowedSchemes`. `createAllowRules([])` is valid and admits nothing. An `AllowRules` object from another copy of the package in the same process is accepted and its source rules are validated again.

### Fixed (an independent review of the allow rules, before release)
- **A literal rule on `0.0.0.0` or `[::]` no longer admits loopback.** Literal origins were checked only for canonical form and mapped/NAT64; the "address it cannot mean" list applied to `addresses` alone. `createAllowRules([{ origin: 'http://0.0.0.0:8080' }])` was accepted, and the OS connects `0.0.0.0` and `::` to loopback, so a rule copied from a service's bind address admitted every local listener on that port (measured: a guarded agent got `200` from the `127.0.0.1` server through `http://0.0.0.0:P/`, and from `::1` through `http://[::]:P/`). A literal now passes the same checks as an entry of `addresses`: unspecified, broadcast, multicast, IPv6 link-local and IPv6 forms of IPv4 are construction errors.
- IPv6 forms of IPv4 in a rule: besides `::ffff:0:0/96` and `64:ff9b::/96`, a range or literal overlapping SIIT `::ffff:0:0:0/96`, local-use NAT64 `64:ff9b:1::/48`, 6to4 `2002::/16`, Teredo `2001::/32` or IPv4-compatible `::/96` (except `::1`) is refused, so a cloud metadata IPv4 cannot enter a rule through them.
- A rule is exact text: whitespace, control characters and percent-encoding in an origin are refused (they were trimmed or decoded); a host of dots only (`http://.`) is refused (it compiled to an empty name); a name must be its canonical form up to letter case, one trailing dot or Unicode for punycode (a full-width letter is refused); a port and a prefix length have no leading zeros; an address is written canonically (`::0.0.0.1` is refused, write `::1`).
- `extraBlockedSubnets` written as IPv4-mapped or NAT64 subnets (`::ffff:10.0.0.0/120`) is compared with a rule as the IPv4 it holds: the rule admits mapped answers by their IPv4, and the comparison was byte-wise, so the conflict was not reported.
- A rule is read once: its fields and `addresses` are copied from their property descriptors, accessors are refused, and the stored source (which another copy of the package recompiles) is built from the same copy. A getter could make the compiled rule and the source differ.
- Labels refuse format characters (bidi overrides, zero-width), line and paragraph separators, private-use and unassigned code points, not only control characters.
- `createGuardedHttp2Connect` refuses `path`, `socketPath` and `socket` in the session options (an exception from the call). They were spread into `tls.connect`, and `path` connected to a unix socket without the host check, the lookup or the rules (also in 0.10.0).
- `nonPublicUrlReason`, `nonPublicHostReason`, `nonPublicResolvedReason`, `isBlockedIp` and `createSafeFetch` throw on `allow` or `onAllowedByRule` instead of ignoring them.
- A host of dots only (`.`, `..`) is refused by form for every client (`host "." does not parse`); it used to reach the resolver as an empty name.
- Tests: `src/allow-rules.spec.ts` builds a rule on `0.0.0.0`, `[::]` and `.` and requests through the guarded agent against the loopback servers (refused at construction, refused by the policy, zero connections at `127.0.0.1` and `::1`); `src/guarded-http2-connect.spec.ts` passes `path`, `socketPath` and `socket` against a real unix socket server (zero connections); `src/create-allow-rules.spec.ts` covers every refused form, getters and a proxy answering differently per read, mapped and NAT64 `extraBlockedSubnets`, and the check-only functions. Mutations, each counted by failed tests with the expected test among them and the mutated tree type-checked: a literal skips the address checks, 14 failed (the agent reached the loopback servers: `200`, one connection); the IPv4-carrying list back to two entries, 11; the whitespace check removed, 4; the percent check removed, 1; dot-only names not refused, 3 (the resolver was asked for `""` and the server got two connections); the name canonical-form check removed, 2; leading-zero port, 1; leading-zero prefix, 1; the address canonical check removed, 2; labels refusing control characters only, 1; accessors accepted, 1; the stored source re-reading the input, 1; mapped/NAT64 `extraBlockedSubnets` compared byte-wise, 3; check-only functions ignoring `allow`, 6; http2 socket options accepted, 3 (one connection at the unix socket server).

### Fixed (a second review, before release)
Each item has a spec that was red before the fix and green after, and a mutation that turns it red again (counted by `Tests: N failed`, the mutated tree type-checked).
- **`createSafeFetch` refuses a dispatcher `createGuardedDispatcher` did not create.** It only checked that `dispatcher` was not null, so `{ dispatcher: new undici.Agent() }` was accepted and only the URL syntax was checked: a name resolving to an internal address and DNS rebinding went through. Every dispatcher from `createGuardedDispatcher` now carries a `Symbol.for` mark (so another copy of the package in the process recognises it); `compose()` keeps it (undici 7 and 8 return a Proxy over the same Agent, checked in the consumer matrix with `interceptors.retry`: an allowed name `200`, a name resolving to an internal address refused). A plain `Agent`, an `Agent` around `createGuardedConnect` built by hand, a `RetryAgent` or `ProxyAgent` around the guarded one, `{}` and a function are exceptions at creation. No escape hatch: every `Agent` option goes through `createGuardedDispatcher(undici, { agent, connect, proxy })`, interceptors through `compose()`. `src/safe-fetch-guarded-dispatcher.spec.ts`; mutations: the check removed, 6 failed; the mark not set, 2.
- **No `timeoutMs` timer is left by input that throws before the request.** The timer was started before `new URL(input)`, `new Headers(init.headers)` and `AbortSignal.any(...)`, outside the `try`: every unparseable URL left a live 30 s timer that held the process and showed up as an open handle (measured: 1 timer before two calls, 3 after). It now starts after them. `src/safe-fetch-timer.spec.ts` (`process.getActiveResourcesInfo()`); mutation, the timer back before the parsing: 3 failed.
- **The connection guard decides the scheme and the port it is given.** `admit` did not look at the scheme: `createGuardedHttp2Connect` passed `url.protocol`, and Node's `http2.connect` with `createConnection` takes any URL, so `ftp://h`, `gopher://h:70` and `ws://h` became h2c to `h`, and `wss://h` became **plain TCP on port 80**. A port of `0` (and, in the proxy and http2 paths, anything `Number()` turns into `NaN`) was admitted with `allowedPorts: 'any'` and then became the default port (`Number(port) || defaultPort`; undici's own connector does the same with `0`). Now any scheme other than `http:`/`https:` is refused (stage `scheme`), a port that is not an integer from 1 to 65535 is refused (stage `port`) also with `'any'`, and the admission returns the decided port, which the proxy tunnel and http2 connect to. No policy bypass was possible (the host and, without `'any'`, the port were checked), but the connection was not the one decided. `src/connection-guard-admit.spec.ts`, `src/proxy-tunnel-head.spec.ts`; mutations: the scheme check removed, 9 failed; the port range check removed, 9.
- **The URL check knows the default port of `ws:` and `wss:`.** It had `https:` 443, `http:` 80, anything else `NaN`, so with `allowedSchemes: ['ws:', 'wss:']` and the default ports `ws://example.com/socket` was always refused, while `allow.match` mapped `ws:` to 80 and `wss:` to 443 with its own copy. One table (`SCHEME_TRANSPORT`) now serves both. `src/url-check-schemes.spec.ts`; mutation, the URL check with its old mapping: 4 failed.
- **Proxy credentials with an empty user name are sent.** `http://:token@proxy:3128` (a token in the password) sent no `Proxy-Authorization`. Now a user or a password is enough, as in curl 8.7.1 and Node 24.22's `NODE_USE_ENV_PROXY` (both sent `Basic` of `:s3cret` against a recording proxy; undici 7.10's `ProxyAgent` sent nothing, it requires both parts). Mutation: 1 failed.
- **The proxy answer head ceiling holds when the head arrives in one chunk.** The 16 KiB check ran only while the end of header was not found, so a head over the ceiling that arrived together with its end was parsed. A head of 16 KiB + 1 bytes ending with its end of header (no prefix without the end is over the ceiling, whatever the packets) is now refused; exactly 16 KiB opens the tunnel. Mutation: 1 failed.
- **c-ares lookups:** a synchronous throw from the AAAA query after the A query was sent cancels the resolver, and the late A answer is dropped (it kept running for nobody). Not reachable with Node's own `dns.Resolver` for a name `resolve4` accepted (the failure is injected); fixed regardless. `src/cares-resolve.spec.ts`; mutation: 1 failed.
- **Policy list settings that came around the types** (`extraBlockedSubnets`, `extraBlockedNameSuffixes`, `extraNat64Prefixes` as a string or with a non-string entry) are an exception naming the setting and the entry, not a `TypeError` from `trim()` deep inside; a string is no longer taken for a list of its characters. Mutation: 6 failed.
- **`createGuardedAgents` builds one guard for the pair** (the policy and the rules were compiled twice, and the two agents had separate lookups); so do `createGuardedAxios` and `createGuardedGot`. Mutation: 1 failed.

### Fixed (a third review, before release)
Each item has a spec that was red before the fix (or, for got, a run of `scripts/client-options-probe.mjs` with real got) and green after, and a mutation that turns it red again (counted by `Tests: N failed` or by the probe's bypass count).
- **No per-request axios or got option opens a connection around the guarded agents.** A settings object cannot give that: axios and got take every setting per request too. Measured with `scripts/client-options-probe.mjs` against loopback servers the guard must refuse (a new connection or a served request counts): through `axios.create(guardedAxiosConfig())` (axios 1.21.1) 16 requests reached a server, with `httpVersion: 2` (axios's own http2 session), another `httpAgent`/`httpsAgent` or `null`/`false` (Node's global agent), `adapter: 'fetch'` or an adapter function, `proxy` set to an allowed host or `null` with `HTTP_PROXY`, a `beforeRedirect` replacing the agents, a `transformRequest` or a later interceptor changing the agent or the adapter, `instance.defaults` changed, and `instance.create()` (a child without the pin); through `got.extend(guardedGotOptions())` 9 with got 16.2.0 (another agent, `agent: { http: undefined | false }`, `http2: true` with `agent: { https: undefined }` (got's own http2 pool), `h2session`, a `beforeRequest` or `beforeRedirect` hook replacing the agent, `got.extend({ agent })`) and 9 with got 13.0.0 (there `http2: true` alone went through http2-wrapper). Now `createGuardedAxios(axios, options?, config?)` and `createGuardedGot(got, options?, defaults?)` build the instance and check the request at the last point the client lets them see: for axios the last `transformRequest` (its `this` is the config axios hands to the adapter, after every interceptor and transform), every redirect hop after `beforeRedirect`, and a guarded `instance.create()`; for got the `request` option, which got calls with the native options after every hook, on every redirect and retry, plus a `beforeRequest` check kept last in the list for a hook that replaces `request` itself. A refused request fails with the new code `ERR_NET_GUARD_CLIENT_OPTION` before connecting; the probe: 0 of 49 rows reach a server (axios 1.21.1, got 16.2.0 and 13.0.0), and allowed requests (an interceptor adding a header, a `create()` child, a POST body, a got hook, `got.extend({ headers })`, `http2: true` on `http:`) still answer `200`. Options the agent already overrides (`lookup`, `family`, `dnsLookup`, `dnsCache`, `dnsLookupIpVersion`) and Node's `NODE_USE_ENV_PROXY` were measured as harmless and pass. `src/guarded-axios.spec.ts` (real axios against the loopback lab: 18 red with the settings object, 15 of them with a server reached; green now), `src/guarded-got.spec.ts` (the request function and the hook against the lab), the consumer matrix's client cases (real got). Mutations: the last-transform check removed, 16 failed; the `beforeRedirect` wrapper removed, 2; `create()` not guarded, 1; `httpVersion: 2` admitted, 3; `proxy` admitted, 2; `adapter` admitted, 3; fixed keys accepted at creation, 6; the got agent check removed, 4 (and 8 probe rows reached a server with real got 16.2.0); the hook not kept last, 1; the `request` check removed, 1; `h2session` admitted, 1.
- **The system lookup ceiling is read once, at the first system lookup**, and kept in the shared state. It read `UV_THREADPOOL_SIZE` on every lookup, and libuv reads it once, at the first use of its pool: measured on Node 24.22.1 with eight equal pool tasks, an assignment in code after one `fs.readFile` left the pool at 4 threads while the ceiling rose to 3 (now it stays 1); an assignment in the body of an ESM entry, after its imports (this package included) were evaluated, gave 8 threads, so the value is not read when the package loads either. `netGuardStats().systemLookups.limit` before the first system lookup shows what the environment would give now, without fixing it; the busy errors name the pool size read. `src/system-lookup-pool.spec.ts` (red on the previous code: a ceiling of 31 and 5 lookups in a pool of 8 after the change); mutations: read on every call, 1 failed; fixed by a `netGuardStats()` call, 1.
- `svc` in `BLOCKED_NAME_SUFFIXES` checked against the IANA root zone list (`tlds-alpha-by-domain.txt`, version 2026120800): not delegated; kept.

### Fixed (an independent check, before release)
Each item has a spec that was red before the fix and green after, and a mutation that turns it red again (counted by `Tests: N failed`); the rows were added to `scripts/client-options-probe.mjs`, which now has 58 rows (0 reach a server with axios 1.21.1, got 16.2.0 and 13.0.0; through a settings object built as 0.10.0 did, 32 do) and 9 allowed requests (all `200`).
- **The axios check cannot be removed through the interceptor manager.** It was registered with `interceptors.request.use`, so `clear()`, `eject(0)`, a new `handlers` array or a new manager dropped it, and with `transitional.legacyInterceptorReqResOrdering: false` axios runs a later interceptor after the guard's, which could replace the transform list the check was appended to: with each of the six, a request with another agent, `httpVersion: 2` or `adapter: 'fetch'` reached the loopback server. The manager's `forEach` now hands the guard's interceptor to axios before and after the caller's (one of the two runs last in either order), and `instance.interceptors.request` is read-only. `src/guarded-axios.spec.ts`; mutations: the first hand-over removed, 1 failed; the last one removed, 1; the manager left writable, 1.
- **A `beforeRedirect` hook that replaces follow-redirects' `nativeProtocols`** (the module that makes the next hop, as `transport` does for the first) is refused; a module ignoring the agent reached the loopback server. Mutation: 1 failed.
- **`httpVersion` must be the number or string `1`:** an object whose `valueOf` answered `1` to the check and `2` to axios opened axios's http2 session. Mutation: 1 failed.
- **got's `cache` option works.** got's cache path calls the `request` function as `(options, callback)` (the other form `http.request` takes), and the guard read the options as the URL and refused every cached request, also to an allowed origin (`ERR_NET_GUARD_CLIENT_OPTION`, got 16.2.0 and 13.0.0). Both forms are checked the same way now: the agent, the scheme (`http:` or `https:`, so missing is refused), `createConnection`, `socketPath`, `h2session`. With real got the allowed origin answers `200` and the second request comes from the cache; `cache` with another agent is refused. `src/guarded-got.spec.ts`; mutations: a missing scheme taken as `http:`, 1 failed; the agent unchecked in this form, 1.

### Changed (breaking, from the second review)
- `createSafeFetch` throws on a dispatcher without the mark (see above). A dispatcher from net-guard before 0.11.0 carries none: use 0.11.0 or later for both.
- The URL checks (`nonPublicUrlReason`, the safe fetch, every redirect hop) refuse a URL with credentials (`user:pass@`, a user or a password alone) with the new stage `userinfo`, before the allow rules: fetch refuses such a URL anyway, a client that sends them would send a secret the URL carried, and `https://trusted.example@10.0.0.1/` reads to a person as another host. `allow.match()` still names the rule by origin (userinfo is not part of it; the host decides, as at connect time). `BLOCK_STAGE.userinfo` is new.
- `BLOCKED_NAME_SUFFIXES` has `svc`: Kubernetes service names written short (`billing.prod.svc`) passed the checks without DNS, though they lead into the cluster. `svc` is not a delegated top-level domain (absent from the IANA list `tlds-alpha-by-domain.txt`, version 2026120800; the package carries no TLD list). An allow rule still overrides it.
- The connection guard refuses schemes other than `http:`/`https:` and ports outside 1–65535 (see above); `Admission` has `port`.
- An allow rule against the same client's `extraBlocked*` settings stays an exception at creation (the operator's explicit "never" wins; a rule overrides only the built-in lists), and the message now names the entry as written and the way out: `allow rule #0 ("models"): 10.20.0.7/32 overlaps the extraBlockedSubnets entry "10.20.0.0/16" (10.20.0.0/16); an allow rule overrides the built-in lists, never the same client's extraBlocked* settings: remove the rule, or narrow the entry so that it does not cover the rule`. Letting either side win silently would be a guess about which one the operator meant. Mutation, the entry as written dropped: 2 failed.
- Errors from `createGuardedAgents` (and the two wrappers) name `createGuardedAgents`, not `createGuardedHttpAgent`.

### Changed (breaking, from the third review)
- `guardedAxiosConfig` and `guardedGotOptions` are removed: a settings object cannot stop a request from overriding it. Use `createGuardedAxios(axios, options?, config?)` and `createGuardedGot(got, options?, defaults?)`; their `options` take the `https.Agent` settings too (`ca`, ...).
- `NET_GUARD_ERROR_CODE.clientOption` (`ERR_NET_GUARD_CLIENT_OPTION`) is new.
- `UV_THREADPOOL_SIZE` changed in code after the first system lookup no longer changes the ceiling.

### Changed (breaking)
- `BLOCK_STAGE` has a new value, `ruleAddress: 'rule-address'`, in `onBlocked`, `BlockedDestinationError.stage` and `netGuardStats().blocked`.
- `NetGuardStats` has a new field, `allowed`; `BlockedEvent` has a new field, `rule`.
- `createGuardedLookup` throws when `allow` is passed: a bare lookup sees no scheme or port, so it cannot apply an exact rule.
- `createGuardedHttp2Connect` throws on `path`, `socketPath` or `socket` in the session options; `GuardedHttp2Connect` omits `path` and `socket` from the options type.
- A host of dots only is refused by form (stage `host`) instead of going to the resolver.

### Migration
- `axios.create(guardedAxiosConfig(options))` → `createGuardedAxios(axios, options, { ...your axios settings })`; `got.extend(guardedGotOptions(options))` → `createGuardedGot(got, options, { ...your got settings })`:

  ```ts
  // 0.10.0
  const client = axios.create({ ...guardedAxiosConfig({ timeoutMs: 5_000 }), baseURL: 'https://api.example.com' });
  const gotClient = got.extend({ prefixUrl: 'https://api.example.com' }, guardedGotOptions());
  // 0.11.0
  const client = createGuardedAxios(axios, { timeoutMs: 5_000 }, { baseURL: 'https://api.example.com' });
  const gotClient = createGuardedGot(got, {}, { prefixUrl: 'https://api.example.com' });
  ```

  A request that passed `httpVersion: 2`, its own agent, `adapter`, `transport`, `socketPath` or `proxy` (axios), or `agent`, `request`, `h2session`, `createConnection` or a unix socket (got) is now refused: use `createGuardedHttp2Connect` for HTTP/2 and `createGuardedProxyAgents` for a proxy, and keep unix sockets outside the guard. For a total got time ceiling add `retry: { limit: 0 }`.
- An exhaustive `switch` over `BlockStage` must handle `'rule-address'`.
- Code that builds `NetGuardStats` or `BlockedEvent` values by hand (test fakes) adds `allowed: {}` and `rule: undefined`.
- An http2 session over a unix socket or an existing socket is not a network target: connect it with `node:http2` directly, outside the guard.
- `createSafeFetch({ dispatcher })`: build the dispatcher with `createGuardedDispatcher(undici, { agent, connect, proxy, ...policy })` instead of `new undici.Agent({ connect: createGuardedConnect(...) })`; add interceptors with `dispatcher.compose(...)`.
- A URL with credentials: send them in a header (`Authorization`), not in the URL; an exhaustive `switch` over `BlockStage` handles `'userinfo'`.
- A short Kubernetes service name (`x.ns.svc`) refused by form: write the FQDN, or an allow rule for it.
- Code that matched `createGuardedHttpAgent:` in errors from `createGuardedAgents` matches `createGuardedAgents:`.
- Nothing changes for code that does not pass `allow`, apart from the two refusals above: the refusals, their stages and reasons are the same as in 0.10.0.

### Internal
- One canonicalizer (`canonicalizeHost`) for request hosts, DNS questions and rule origins; `classifyHost` applies the policy on top of it, with the same reasons as before.
- The connection guard answers `admit(scheme, host, port, defaultPort)` with a refusal or the lookup to connect with (the policy one, or the one bound to the matched rule). undici reads `lookup` only from the options `buildConnector` was built with, so `createGuardedConnect` builds one base connector per lookup an admission can return (the policy one and one per rule).

### Documentation
- README: a section "Allow rules" (the pair and the two bypasses it closes, exact forms, one object for every client, rules on the application's own client and not on the client for user URLs, construction errors, metadata only exactly, internal names and the resolver, observability); "Audit and metrics", "Guarantees and limits" ("Allow rules are exact origins pinned to addresses" replaces "No allow rules"), "Failure behavior" and "Why not X?" (`guarded-fetch` is ahead with wildcard host lists and opaque errors, its `trustedOrigins` admits an exact origin without checking the address; `request-filtering-agent` with a `filter` callback) updated; the same in README.ru.md. The comparison tables were re-measured on 0.11.0: the cells are the same as on 0.10.0.
- `examples/allow-rules.ts`: the README example, type-checked.
- README (and README.ru.md), from the second review: the safe fetch needs a dispatcher from `createGuardedDispatcher` (or its `compose()`); the precedence of allow rules (they override the built-in lists, never the client's own `extraBlocked*`); `onAllowedByRule` fires per new TCP connection, not per request (keep-alive and http2 sessions reuse it); Kubernetes and Docker names with the default resolver, measured on a Docker network (a compose-style dotless name resolves with c-ares because Docker's DNS answers it; a short name completed only by `search` with `ndots:5` failed with c-ares and connected with `resolver: 'system'`; the FQDN connected with both); sizing `UV_THREADPOOL_SIZE` (`2N + 1` for N system slots, set in the environment: libuv reads it once) and why there is no start-up warning (the bench re-run on this version gave the same cells); axios `timeout` is per response head plus socket idle, not a total cap (`AbortSignal.timeout` per request), `maxContentLength` covers streamed responses in axios 1.21.1; proxy credentials with a user or a password alone; credentials in URLs refused; `ws:`/`wss:` default ports.
- README (and README.ru.md), from the third review: `createGuardedAxios` and `createGuardedGot` with the table of every per-request option the probe tries (the settings object of 0.10.0 against now, with axios 1.21.1, got 16.2.0 and 13.0.0); got's `timeout.request` measured (got 16.2.0: one timer per attempt across redirects and the body; got 13.0.0: restarted per redirect; a retried GET multiplies it); `UV_THREADPOOL_SIZE` read once, with the measurement; compatibility: axios and got versions.

### Development
- `scripts/client-options-probe.mjs`: every per-request axios and got option that could connect around the agents, against loopback servers; part of `scripts/consumer-matrix.sh` (new client cases: axios 1.21.1 with got 16.2.0, 15.1.0, 14.6.6 and 13.0.0, tsc with their real types and the probe; `scripts/consumer-matrix.sh clients` runs only them). The undici cases ran with every listed version, 7.30.2 and 8.0.0 included (now in the local store). axios 1.21.1 is a devDependency (`src/guarded-axios.spec.ts`).
- `repro/ssrf-compare`: seven allow rule rows (`scope: 'allow'`, net-guard subjects with `allow` only), each with an explicit `expect` and a `probe` address: the allowed origin reached; another name of the allowed address, the allowed name re-pointed at `169.254.169.254` (refused by the rule's address pin, checked in the error text), the allowed name on another port and over https, and a redirect from the allowed origin to the metadata address blocked; a public page redirecting to the allowed origin reached (documented). The run exits 1 when a row differs from its `expect` (checked by flipping one `expect`: exit 1), 64 when an allow row has no `expect` or `probe`. `repro/README.md` shows the output of a run on 0.11.0.

- `scripts/consumer-matrix.sh`: `createSafeFetch` refuses a plain `Agent` and accepts `compose()` of the guarded one, which still refuses a name resolving to an internal address (run offline on undici 7.10.0 and 8.12.4 with TypeScript 6.0.3 and 7.0.2: green). `repro/ssrf-compare` re-run on this version: the same cells.

### Tests
- `src/allow-rules.spec.ts`: the case table through the http(s) agents, real axios with `createGuardedAxios`, the undici connector, the dispatcher and the safe fetch against servers on `127.0.0.1` and `::1` with the same port number (an unchecked connection to `::1` would reach a server, so a refusal is asserted by stage, `rule` and zero connections): no rules, `[]`, an admitted name and its canonical forms, another name of the allowed address, the allowed name re-pointed to `::1` (`rule-address`), every address vs some, IPv4-mapped answers, another port and another scheme (near misses), TLS with a rule, literal rules in WHATWG spellings, the mapped form and `localhost` of an allowed literal, IPv6 literals, two rules for one host on two ports, a throwing hook, traffic no rule names; userinfo and a zone through a raw request.
- `src/allow-rules-safe-fetch.spec.ts` (rules from the dispatcher, a dispatcher without them, redirects out of and into an allowed origin, the URL check alone with a recording `fetch`, sensitive headers between two allowed origins, rules from a second copy of the package, construction conflicts), `src/allow-rules-proxy.spec.ts` (the proxy gets `CONNECT` to the literal the rule checked, none for another name, the re-pointed name or a rule naming the proxy), `src/allow-rules-http2.spec.ts`, `src/allow-rule-lookup.spec.ts` (the bound lookup without sockets: a public answer outside the rule is refused, another hostname is refused, mapped and NAT64 answers, empty and garbage answers, literal rules without DNS, near misses), `src/create-allow-rules.spec.ts` (the construction table), `src/architecture/admission-everywhere.spec.ts` (every file that builds a guard admits through it, no guard-wide lookup outside the guard, every proxy tunnel resolves with the admission lookup; the sample is asserted), plus the forwarding and frozen-exports specs.
- Mutations, each counted by failed tests (`Tests: N failed`) with the expected test among them, the mutated tree type-checked: the rule key ignores the port, 10 failed; ignores the scheme, 5; a name rule skips the address check, 23; `some` instead of `every`, 5; an address a rule names passes for any name, 7; a matched rule falls back to the policy, 23; `[]` admits everything, 4; unknown keys ignored, 1; undici uses one connector for rule traffic, 27; undici per-rule connectors with an unchecked lookup, 24; the safe fetch URL check ignores the rules, 8; the safe fetch skips the hop re-check after a rule origin, 1; the bound lookup accepts another hostname, 1; unmapping removed, 6; the metadata containment check removed, 3; trailing-dot stripping removed, 5; `allow` dropped from the guard option keys, 36; a hook exception cancels the connection, 5; a hook exception swallowed without a warning, 5; the proxy tunnel resolves with the policy lookup, 4 (two of them the gate); with an unchecked lookup, 2; http2 keeps the policy lookup, 2 (one the gate); a rule matched on the raw host, 10; the near-miss `rule` not set, 9; `rule-address` counted under `address`, 5.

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
