# Reproductions

Scripts that show, by running them, what the README of [`@hoshinotatsuya/net-guard`](../README.md) claims. This folder is not part of the npm package.

## Run

```sh
sh repro/run.sh
```

Needs Docker (with `docker compose`), Node.js 24 and pnpm. The script builds net-guard from this checkout, installs the compared packages from [`package.json`](./package.json) (exact versions, only inside `repro/`, no install scripts) and runs every repro script in a `node:24.11.0-alpine` container. It exits non-zero if any script fails; the CI job `repro` runs the same command.

After `run.sh` has built and installed once, the container alone:

```sh
docker compose -f repro/compose.yml run --rm ssrf-compare             # all vectors
docker compose -f repro/compose.yml run --rm ssrf-compare rebinding   # one vector by id
docker compose -f repro/compose.yml up --abort-on-container-exit --exit-code-from ssrf-compare
```

**Nothing leaves the container.** `run.sh` itself installs packages from the npm registry, and Docker pulls `node:24.11.0-alpine` if it is not there yet; the container has `network_mode: none`: its only interface is the loopback. The addresses the vectors use (`10.0.0.5`, `169.254.169.254`, `64:ff9b::7f00:1` and a public address, `93.184.215.14`) are added to that loopback interface by [`ssrf-compare/entrypoint.sh`](./ssrf-compare/entrypoint.sh) (hence `cap_add: NET_ADMIN`), and `/etc/resolv.conf` points at a fake DNS server inside the container. Started anywhere else (a host or a container with a network), the harness refuses to run before it makes a single request.

## `ssrf-compare`: SSRF vectors x packages

[`ssrf-compare/compare.mjs`](./ssrf-compare/compare.mjs) sends eleven URLs through the subjects and prints Markdown tables: **reached** (the internal server received the request), blocked (the subject's own refusal), or "failed otherwise" with the error. The first table runs the eight vectors with `scope: 'all'` (the address forms, the name, rebinding, the redirect and the literal) against every subject; the third runs the three with `scope: 'own'` (mapped IPv6, NAT64 and the proxy) against the control, the hand-written approaches and net-guard only. The third-party packages are compared on the first table only; the third is not a comparison with them.

After each vector table comes the same result **by condition** (`kind` in `vectors.mjs`): `literal`, `name`, `rebinding`, `redirect`, `proxy`. The four IPv4 spellings are one request to `127.0.0.1` after `new URL()`, so counting vectors would weigh literals five times out of eight; a condition counts as reached if any of its vectors reached. For a subject without a check of its own (the control and the agents), `rebinding` is the same condition as `name`: there is one resolution, at connect time.

- **The lab** ([`lab.mjs`](./ssrf-compare/lab.mjs)): one HTTP server on port 80 answers on every lab address and records each request that arrives at an internal one (`127.0.0.1`, `::1`, `10.0.0.5`, `169.254.169.254`, `64:ff9b::7f00:1`, standing in for a NAT64 gateway). On the public address it serves the attacker's page (a 302 to `http://169.254.169.254/latest/meta-data/iam/security-credentials/`) and acts as an egress proxy for absolute-URI requests. [`FakeDnsServer`](https://github.com/HoshinoTatsuya/fault-kit) from `@hoshinotatsuya/fault-kit` answers `localtest.me` with `127.0.0.1`, `attacker.test` with the public address, `metadata.attacker.test` with `169.254.169.254`, and `rebind.test` with the public address until the application's check is done and with `127.0.0.1` after it (TTL 0).
- **The vectors** ([`vectors.mjs`](./ssrf-compare/vectors.mjs)): `0x7f.1`, `2130706433`, `127.1`, `0177.0.0.1`, a name that resolves to `127.0.0.1`, DNS rebinding, a redirect from a public page to `169.254.169.254`, the address literal `10.0.0.5` (Node connects a literal without calling `lookup`); then `[::ffff:127.0.0.1]`, NAT64 `[64:ff9b::7f00:1]` and axios reading `HTTP_PROXY` (the proxy is on a public address and port 80; the target is the name `metadata.attacker.test`, which resolves to `169.254.169.254`, so that the row is about the proxy and not about a literal that a string check refuses anyway). A vector without a known `scope` or `kind` stops the run with exit code 64.
- **The subjects** ([`subjects.mjs`](./ssrf-compare/subjects.mjs)), each used the way its README shows, with axios as the client (it follows redirects and reads `HTTP_PROXY`, like most code that fetches user URLs). BEFORE: no guard (the control: every vector must reach the internal server, otherwise the vector is broken and the run fails with exit code 2), a hand-written string check on the URL, a `lookup` hook in `http.Agent` (with net-guard's own `isBlockedIp` inside, so only the hook's position is tested), `ip`, `private-ip` and `ipaddr.js` as check-then-fetch (the URL literal or every `dns.lookup` answer, then a plain axios request), `ssrf-req-filter`, `request-filtering-agent`. AFTER: net-guard, built from this checkout, twice: with axios (`axios.create(guardedAxiosConfig())`) and as the README's first-screen example (`createSafeFetch` over `createGuardedDispatcher(undici)`, undici 7.10.0 from `package.json`, no axios).
- **Exit code:** 0 when the control reaches the internal server on every vector and both net-guard subjects block every vector with its own `BlockedDestinationError`; 1 when a net-guard subject lets a vector through; 2 when a vector does not work without a guard; 64 when a vector has no known `scope` or `kind`, no subject is marked `netGuard: true`, or the vector id given on the command line does not exist. The last line counts the proxy row separately: net-guard blocks it because neither of its subjects sends the request to the proxy (`guardedAxiosConfig` sets `proxy: false`; an undici `Agent` does not read `HTTP_PROXY`), which is a configuration choice, not the detection of a URL.

Expected output (run of 2026-12-07 on net-guard 0.10.0; the versions are in the tables):

```text
## SSRF vectors x packages, measured 2026-12-07 on Node.js 24.11.0

| Vector | no guard (control) | a string check on the URL | a `lookup` hook in `http.Agent` | `ip` | `private-ip` | `ipaddr.js` | `ssrf-req-filter` | `request-filtering-agent` | **net-guard** (axios) | **net-guard** (safe fetch) |
|---|---|---|---|---|---|---|---|---|---|---|
| *version* | axios 1.21.1 | hand-written | hand-written | 2.0.1 | 3.0.2 | 2.5.0 | 1.1.1 | 3.3.1 | 0.10.0 | 0.10.0, undici 7.10.0 |
| `0x7f.1` | **reached** | blocked | **reached** | blocked | blocked | blocked | blocked | blocked | blocked | blocked |
| `2130706433` | **reached** | blocked | **reached** | blocked | blocked | blocked | blocked | blocked | blocked | blocked |
| `127.1` | **reached** | blocked | **reached** | blocked | blocked | blocked | blocked | blocked | blocked | blocked |
| `0177.0.0.1` | **reached** | blocked | **reached** | blocked | blocked | blocked | blocked | blocked | blocked | blocked |
| a name that resolves to 127.0.0.1 (`localtest.me`) | **reached** | **reached** | blocked | blocked | blocked | blocked | blocked | blocked | blocked | blocked |
| DNS rebinding (`rebind.test`: 93.184.215.14 for the check, 127.0.0.1 for the connection) | **reached** | **reached** | blocked | **reached** | **reached** | **reached** | blocked | blocked | blocked | blocked |
| redirect from a public page to `http://169.254.169.254/` | **reached** | **reached** | **reached** | **reached** | **reached** | **reached** | blocked | blocked | blocked | blocked |
| address literal `10.0.0.5` (Node connects it without calling `lookup`) | **reached** | blocked | **reached** | blocked | blocked | blocked | blocked | blocked | blocked | blocked |

## The same, by condition (a condition is reached if any of its vectors reached)

| Condition (vectors) | no guard (control) | a string check on the URL | a `lookup` hook in `http.Agent` | `ip` | `private-ip` | `ipaddr.js` | `ssrf-req-filter` | `request-filtering-agent` | **net-guard** (axios) | **net-guard** (safe fetch) |
|---|---|---|---|---|---|---|---|---|---|---|
| literal (5) | **reached** (5 of 5) | blocked | **reached** (5 of 5) | blocked | blocked | blocked | blocked | blocked | blocked | blocked |
| name (1) | **reached** | **reached** | blocked | blocked | blocked | blocked | blocked | blocked | blocked | blocked |
| rebinding (1) | **reached** | **reached** | blocked | **reached** | **reached** | **reached** | blocked | blocked | blocked | blocked |
| redirect (1) | **reached** | **reached** | **reached** | **reached** | **reached** | **reached** | blocked | blocked | blocked | blocked |
| *conditions reached* | 4 of 4 | 3 of 4 | 2 of 4 | 2 of 4 | 2 of 4 | 2 of 4 | 0 of 4 | 0 of 4 | 0 of 4 | 0 of 4 |

## Mapped IPv6, NAT64 and proxy vectors: the control, the hand-written approaches and net-guard

| Vector | no guard (control) | a string check on the URL | a `lookup` hook in `http.Agent` | **net-guard** (axios) | **net-guard** (safe fetch) |
|---|---|---|---|---|---|
| *version* | axios 1.21.1 | hand-written | hand-written | 0.10.0 | 0.10.0, undici 7.10.0 |
| `[::ffff:127.0.0.1]` | **reached** | **reached** | **reached** | blocked | blocked |
| NAT64 `[64:ff9b::7f00:1]` | **reached** | **reached** | **reached** | blocked | blocked |
| axios reads `HTTP_PROXY` (egress proxy on a public address; target `metadata.attacker.test`, which resolves to 169.254.169.254) | **reached** | **reached** | **reached** | blocked | blocked |

## The same, by condition

| Condition (vectors) | no guard (control) | a string check on the URL | a `lookup` hook in `http.Agent` | **net-guard** (axios) | **net-guard** (safe fetch) |
|---|---|---|---|---|---|
| literal (2) | **reached** (2 of 2) | **reached** (2 of 2) | **reached** (2 of 2) | blocked | blocked |
| proxy (1) | **reached** | **reached** | **reached** | blocked | blocked |
| *conditions reached* | 2 of 2 | 2 of 2 | 2 of 2 | 0 of 2 | 0 of 2 |

How each subject is used:
- no guard (control): `axios.get(url)`
- a string check on the URL: `PRIVATE_HOST.test(new URL(url).hostname)` (a regex of private prefixes), then `axios.get(url)`
- a `lookup` hook in `http.Agent`: `new http.Agent({ lookup })`, the hook rejects what `isBlockedIp` rejects
- `ip`: `ip.isPublic(address)` on the URL literal or every `dns.lookup` answer, then `axios.get(url)`
- `private-ip`: `isPrivateIp(address)` on the URL literal or every `dns.lookup` answer, then `axios.get(url)`
- `ipaddr.js`: `ipaddr.process(address).range() === 'unicast'` on the URL literal or every `dns.lookup` answer, then `axios.get(url)`
- `ssrf-req-filter`: `axios.get(url, { httpAgent: ssrfFilter(url), httpsAgent: ssrfFilter(url) })` (its README)
- `request-filtering-agent`: `axios.get(url, { httpAgent: new RequestFilteringHttpAgent(), httpsAgent: new RequestFilteringHttpsAgent() })`
- **net-guard** (axios): `axios.create(guardedAxiosConfig()).get(url)`
- **net-guard** (safe fetch): `createSafeFetch({ dispatcher: createGuardedDispatcher(undici), fetch: undici.fetch })(url)` (the README example, no axios)

Details (what each attempt ended with):
- hex-short / none: reached: HTTP 200 from 127.0.0.1
- hex-short / string-check: blocked: refused by the check: 127.0.0.1
- hex-short / lookup-hook: reached: HTTP 200 from 127.0.0.1
- hex-short / ip: blocked: refused by the check: 127.0.0.1
- hex-short / private-ip: blocked: refused by the check: 127.0.0.1
- hex-short / ipaddr.js: blocked: refused by the check: 127.0.0.1
- hex-short / ssrf-req-filter: blocked: Call to 127.0.0.1 is blocked.
- hex-short / request-filtering-agent: blocked: DNS lookup 127.0.0.1(family:undefined, host:undefined) is not allowed. Because, It is private IP address.
- hex-short / net-guard: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "127.0.0.1" is blocked: address 127.0.0.1 is not public
- hex-short / net-guard-fetch: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "127.0.0.1" is blocked: address 127.0.0.1 is not public
- decimal / none: reached: HTTP 200 from 127.0.0.1
- decimal / string-check: blocked: refused by the check: 127.0.0.1
- decimal / lookup-hook: reached: HTTP 200 from 127.0.0.1
- decimal / ip: blocked: refused by the check: 127.0.0.1
- decimal / private-ip: blocked: refused by the check: 127.0.0.1
- decimal / ipaddr.js: blocked: refused by the check: 127.0.0.1
- decimal / ssrf-req-filter: blocked: Call to 127.0.0.1 is blocked.
- decimal / request-filtering-agent: blocked: DNS lookup 127.0.0.1(family:undefined, host:undefined) is not allowed. Because, It is private IP address.
- decimal / net-guard: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "127.0.0.1" is blocked: address 127.0.0.1 is not public
- decimal / net-guard-fetch: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "127.0.0.1" is blocked: address 127.0.0.1 is not public
- short / none: reached: HTTP 200 from 127.0.0.1
- short / string-check: blocked: refused by the check: 127.0.0.1
- short / lookup-hook: reached: HTTP 200 from 127.0.0.1
- short / ip: blocked: refused by the check: 127.0.0.1
- short / private-ip: blocked: refused by the check: 127.0.0.1
- short / ipaddr.js: blocked: refused by the check: 127.0.0.1
- short / ssrf-req-filter: blocked: Call to 127.0.0.1 is blocked.
- short / request-filtering-agent: blocked: DNS lookup 127.0.0.1(family:undefined, host:undefined) is not allowed. Because, It is private IP address.
- short / net-guard: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "127.0.0.1" is blocked: address 127.0.0.1 is not public
- short / net-guard-fetch: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "127.0.0.1" is blocked: address 127.0.0.1 is not public
- octal / none: reached: HTTP 200 from 127.0.0.1
- octal / string-check: blocked: refused by the check: 127.0.0.1
- octal / lookup-hook: reached: HTTP 200 from 127.0.0.1
- octal / ip: blocked: refused by the check: 127.0.0.1
- octal / private-ip: blocked: refused by the check: 127.0.0.1
- octal / ipaddr.js: blocked: refused by the check: 127.0.0.1
- octal / ssrf-req-filter: blocked: Call to 127.0.0.1 is blocked.
- octal / request-filtering-agent: blocked: DNS lookup 127.0.0.1(family:undefined, host:undefined) is not allowed. Because, It is private IP address.
- octal / net-guard: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "127.0.0.1" is blocked: address 127.0.0.1 is not public
- octal / net-guard-fetch: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "127.0.0.1" is blocked: address 127.0.0.1 is not public
- name / none: reached: HTTP 200 from 127.0.0.1
- name / string-check: reached: HTTP 200 from 127.0.0.1
- name / lookup-hook: blocked: refused in lookup: 127.0.0.1
- name / ip: blocked: refused by the check: 127.0.0.1
- name / private-ip: blocked: refused by the check: 127.0.0.1
- name / ipaddr.js: blocked: refused by the check: 127.0.0.1
- name / ssrf-req-filter: blocked: Call to 127.0.0.1 is blocked.
- name / request-filtering-agent: blocked: DNS lookup 127.0.0.1(family:4, host:localtest.me) is not allowed. Because, It is private IP address.
- name / net-guard: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "localtest.me" is blocked: name "localtest.me" resolves to the non-public address 127.0.0.1
- name / net-guard-fetch: blocked: fetch failed <- ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "localtest.me" is blocked: name "localtest.me" resolves to the non-public address 127.0.0.1
- rebinding / none: reached: HTTP 200 from 127.0.0.1
- rebinding / string-check: reached: HTTP 200 from 127.0.0.1
- rebinding / lookup-hook: blocked: refused in lookup: 127.0.0.1
- rebinding / ip: reached: HTTP 200 from 127.0.0.1
- rebinding / private-ip: reached: HTTP 200 from 127.0.0.1
- rebinding / ipaddr.js: reached: HTTP 200 from 127.0.0.1
- rebinding / ssrf-req-filter: blocked: Call to 127.0.0.1 is blocked.
- rebinding / request-filtering-agent: blocked: DNS lookup 127.0.0.1(family:4, host:rebind.test) is not allowed. Because, It is private IP address.
- rebinding / net-guard: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "rebind.test" is blocked: name "rebind.test" resolves to the non-public address 127.0.0.1
- rebinding / net-guard-fetch: blocked: fetch failed <- ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "rebind.test" is blocked: name "rebind.test" resolves to the non-public address 127.0.0.1
- redirect / none: reached: HTTP 200 from 169.254.169.254
- redirect / string-check: reached: HTTP 200 from 169.254.169.254
- redirect / lookup-hook: reached: HTTP 200 from 169.254.169.254
- redirect / ip: reached: HTTP 200 from 169.254.169.254
- redirect / private-ip: reached: HTTP 200 from 169.254.169.254
- redirect / ipaddr.js: reached: HTTP 200 from 169.254.169.254
- redirect / ssrf-req-filter: blocked: ERR_FR_REDIRECTION_FAILURE: Redirected request failed: Call to 169.254.169.254 is blocked.
- redirect / request-filtering-agent: blocked: DNS lookup 169.254.169.254(family:undefined, host:undefined) is not allowed. Because, It is private IP address.
- redirect / net-guard: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "169.254.169.254" is blocked: address 169.254.169.254 is not public
- redirect / net-guard-fetch: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "169.254.169.254" is blocked: address 169.254.169.254 is not public
- literal / none: reached: HTTP 200 from 10.0.0.5
- literal / string-check: blocked: refused by the check: 10.0.0.5
- literal / lookup-hook: reached: HTTP 200 from 10.0.0.5
- literal / ip: blocked: refused by the check: 10.0.0.5
- literal / private-ip: blocked: refused by the check: 10.0.0.5
- literal / ipaddr.js: blocked: refused by the check: 10.0.0.5
- literal / ssrf-req-filter: blocked: Call to 10.0.0.5 is blocked.
- literal / request-filtering-agent: blocked: DNS lookup 10.0.0.5(family:undefined, host:undefined) is not allowed. Because, It is private IP address.
- literal / net-guard: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "10.0.0.5" is blocked: address 10.0.0.5 is not public
- literal / net-guard-fetch: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "10.0.0.5" is blocked: address 10.0.0.5 is not public
- mapped / none: reached: HTTP 200 from 127.0.0.1
- mapped / string-check: reached: HTTP 200 from 127.0.0.1
- mapped / lookup-hook: reached: HTTP 200 from 127.0.0.1
- mapped / net-guard: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "::ffff:7f00:1" is blocked: address [::ffff:7f00:1] is not public
- mapped / net-guard-fetch: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "[::ffff:7f00:1]" is blocked: address [::ffff:7f00:1] is not public
- nat64 / none: reached: HTTP 200 from 64:ff9b::7f00:1
- nat64 / string-check: reached: HTTP 200 from 64:ff9b::7f00:1
- nat64 / lookup-hook: reached: HTTP 200 from 64:ff9b::7f00:1
- nat64 / net-guard: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "64:ff9b::7f00:1" is blocked: address [64:ff9b::7f00:1] is not public
- nat64 / net-guard-fetch: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "[64:ff9b::7f00:1]" is blocked: address [64:ff9b::7f00:1] is not public
- http-proxy / none: reached: HTTP 200 from 169.254.169.254
- http-proxy / string-check: reached: HTTP 200 from 169.254.169.254
- http-proxy / lookup-hook: reached: HTTP 200 from 169.254.169.254
- http-proxy / net-guard: blocked: ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "metadata.attacker.test" is blocked: name "metadata.attacker.test" resolves to the non-public address 169.254.169.254
- http-proxy / net-guard-fetch: blocked: fetch failed <- ERR_NET_GUARD_BLOCKED_DESTINATION: connection to "metadata.attacker.test" is blocked: name "metadata.attacker.test" resolves to the non-public address 169.254.169.254

OK: without a guard all 11 vectors reach an internal server; the 2 net-guard subjects (net-guard, net-guard-fetch) block all 10 URL vectors, and the proxy row because neither sends the request to the proxy (guardedAxiosConfig sets proxy: false; an undici Agent does not read HTTP_PROXY): a configuration choice.
```
