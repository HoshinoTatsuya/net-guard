# @hoshinotatsuya/net-guard

[![npm](https://img.shields.io/npm/v/@hoshinotatsuya/net-guard.svg)](https://www.npmjs.com/package/@hoshinotatsuya/net-guard)
[![CI](https://github.com/HoshinoTatsuya/net-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/HoshinoTatsuya/net-guard/actions/workflows/ci.yml)

[Russian version](./README.ru.md) · [Changelog](./CHANGELOG.md)

When your Node.js service fetches a URL a user gave it, a check on the URL string still lets `http://[::ffff:127.0.0.1]/`, a name that resolves to `10.0.0.5` or a redirect to `169.254.169.254` reach your internal network; net-guard checks the address at the moment the connection is opened, in every common client.

## Install

```sh
npm install @hoshinotatsuya/net-guard
# only for the undici connector, dispatcher and safe fetch (with Node's built-in fetch too: the dispatcher comes from undici):
npm install undici
```

## Example

```ts
import { createGuardedDispatcher, createSafeFetch } from '@hoshinotatsuya/net-guard';
import * as undici from 'undici';

// Every connection is checked when it is opened: the first URL, each redirect, every DNS answer.
const safeFetch = createSafeFetch({ dispatcher: createGuardedDispatcher(undici), fetch: undici.fetch });

export async function fetchUserUrl(url: string): Promise<string> {
  // Rejects http://0x7f.1/, http://[::ffff:127.0.0.1]/, a name that resolves to 10.0.0.5
  // and a redirect to http://169.254.169.254/ before a connection to them is opened.
  const response = await safeFetch(url);
  return response.text();
}
```

The same check is available for `node:http(s)` agents, axios, got, `node:http2` and HTTP proxies; see [Usage and API](#usage-and-api). How a refusal arrives (`BlockedDestinationError`, its `stage`) is shown in [undici and fetch](#undici-and-fetch).

## Why not X?

| Approach | What it checks | What is left open (measured, see the tables below) |
|---|---|---|
| A string check on the URL (`new URL(url).hostname` plus a regex or a list of private ranges) | the text of the host; WHATWG URL already turns `0x7f.1`, `2130706433`, `127.1` and `0177.0.0.1` into `127.0.0.1`, so the regex blocked all four | reached the internal server: `[::ffff:127.0.0.1]` (it becomes `[::ffff:7f00:1]`, which a `127.` pattern does not match), NAT64 `[64:ff9b::7f00:1]`, a name that resolves to `127.0.0.1`, DNS rebinding, a redirect to `169.254.169.254`, and with `HTTP_PROXY` set a name target that the proxy fetched |
| [`ip`](https://www.npmjs.com/package/ip) `isPublic` / [`private-ip`](https://github.com/frenchbread/private-ip), then the request | an address string: the URL literal or every `dns.lookup` answer | reached the internal server through both: DNS rebinding and a redirect to `169.254.169.254` (string classifiers by design: they see neither the second DNS answer nor the redirect). The `ip` advisory [CVE-2024-29415](https://github.com/advisories/GHSA-2p57-rm9w-gvfp) lists `127.1`, `01200034567` and `::fFFf:127.0.0.1` as wrongly public in 2.0.1 and earlier, with no patched version listed; [CVE-2025-8020](https://github.com/advisories/GHSA-9h3q-32c7-r533): `private-ip` 3.0.2 and earlier does not include multicast `224.0.0.0/4` |
| [`ipaddr.js`](https://github.com/whitequark/ipaddr.js) plus `dns.lookup`, then the request (check, then fetch) | the literal in every `inet_aton` form (all four blocked, `10.0.0.5` too) and the DNS answer you looked up | reached the internal server: DNS rebinding (the client connects on its own: it resolves the name again or reuses a keep-alive connection already open to that name, and the check in front sees neither) and a redirect to `169.254.169.254` (every redirect needs the same check by hand). ipaddr.js is a good parser: the gap is in when the check runs, not in the parsing |
| A `lookup` hook in `http.Agent` (`new Agent({ lookup })`), even with net-guard's `isBlockedIp` inside | every name, at connection time (a name resolving to `127.0.0.1` and DNS rebinding were blocked) | reached the internal server on every address literal: the four IPv4 forms, `[::ffff:127.0.0.1]`, NAT64, `10.0.0.5` and the redirect to `169.254.169.254`; with `HTTP_PROXY` set, the only connection the agent opened was the one to the proxy, and the proxy made the request to the target. Node connects a literal without calling `lookup`; the same "control" case is in [`src/guarded-agent.spec.ts`](./src/guarded-agent.spec.ts) |
| [`request-filtering-agent`](https://github.com/azu/request-filtering-agent) | the connected address after DNS, literals included, for each new connection of an `http(s).Agent` | blocked all eight vectors of the first table. Its README: Node's built-in `fetch` is not supported, because it does not take an `http.Agent` ([issue #23](https://github.com/azu/request-filtering-agent/issues/23)). It is ahead where arbitrary logic decides what to let through: `allowPrivateIPAddress: true` plus a `filter` callback; net-guard's [allow rules](#allow-rules) are exact origins pinned to addresses, with no callback |
| [`ssrf-req-filter`](https://github.com/y-mehta/ssrf-req-filter) | the literal host and the resolved address (the socket `'lookup'` event) in `http(s)` agents for axios and node-fetch | blocked all eight vectors of the first table. Its GitHub README (not yet in the 1.1.1 README on npm) lists a known limitation: no check when a custom `lookup` is set (for example `cacheable-lookup` or axios `config.lookup`); undici and `fetch` are not mentioned |
| net-guard | the address at connection time in `http(s)` agents, the undici connector and dispatcher, a safe `fetch` that re-checks every redirect, `http2.connect` and `CONNECT` proxies | blocked all ten URL vectors in both configurations the harness runs: axios with `createGuardedAxios`, and the safe `fetch` of the [example](#example). The `HTTP_PROXY` row is blocked because neither sends the request to the proxy: `createGuardedAxios` fixes `proxy: false` (axios ignores the proxy, connects to the target, and the agent checks it), and an undici `Agent` does not read `HTTP_PROXY`. That is a configuration choice, not detection: it fits applications that do not need a proxy, and where the egress proxy is itself the SSRF control, `proxy: false` routes around it. For those, the [`CONNECT` proxy agents](#lookup-http2-and-proxies) check the target and ask the proxy to connect to the checked address, not the name. Left open: [allow rules](#allow-rules) are exact origins only (no wildcard host lists, no "any name in this range", no callback); the default resolver (c-ares queries) does not read `/etc/hosts`; got is tested against got 16.2.0, 15.1.0, 14.6.6 and 13.0.0 in the consumer matrix, not by the unit tests; see [Guarantees and limits](#guarantees-and-limits) |

Measured on 2026-12-14 on net-guard 0.11.4 (the same cells as the runs of 2026-12-07 and 2026-12-08), Node.js 24.11.0 with axios 1.21.1 as the client, by [`repro/ssrf-compare`](./repro/ssrf-compare) in a container without network (every address, the DNS server and the egress proxy are on its loopback interface). Each package is used the way its README shows; `ip`, `private-ip` and `ipaddr.js` check the URL literal or every `dns.lookup` answer before a plain axios request. net-guard runs twice: with axios (`createGuardedAxios`) and as the example above (`createSafeFetch` over the guarded undici dispatcher, undici 7.10.0, no axios); both columns are the same, so the tables show one. Without a guard, every vector reached the internal server.

The four IPv4 spellings are one request to `127.0.0.1` after `new URL()`, so the first row below is one condition written four ways. Counted by condition (an address literal, a name, rebinding, a redirect), the string check let 3 of 4 through, the `lookup` hook 2, `ip`, `private-ip` and `ipaddr.js` 2 each, and the three agents none; `repro/README.md` prints both counts. For the agents, the rebinding row is the same condition as the name row: they have no check of their own, so there is one resolution, at connect time.

| Vector | string check | `lookup` hook | `ip` 2.0.1 | `private-ip` 3.0.2 | `ipaddr.js` 2.5.0 | `ssrf-req-filter` 1.1.1 | `request-filtering-agent` 3.3.1 | **net-guard** |
|---|---|---|---|---|---|---|---|---|
| `0x7f.1`, `2130706433`, `127.1`, `0177.0.0.1` | blocked | **reached** | blocked | blocked | blocked | blocked | blocked | blocked |
| a name that resolves to `127.0.0.1` | **reached** | blocked | blocked | blocked | blocked | blocked | blocked | blocked |
| DNS rebinding (public for the check, `127.0.0.1` for the connection) | **reached** | blocked | **reached** | **reached** | **reached** | blocked | blocked | blocked |
| redirect from a public page to `169.254.169.254` | **reached** | **reached** | **reached** | **reached** | **reached** | blocked | blocked | blocked |
| address literal `10.0.0.5` (no `lookup` call) | blocked | **reached** | blocked | blocked | blocked | blocked | blocked | blocked |

The third-party columns cover the eight address-form, name, rebinding and redirect vectors above. The harness runs the mapped-IPv6, NAT64 and proxy vectors for net-guard and the hand-written approaches only, so the next table is not a comparison with the third-party packages and says nothing about any of them, either way.

| Vector | string check | `lookup` hook | **net-guard** |
|---|---|---|---|
| `[::ffff:127.0.0.1]` | **reached** | **reached** | blocked |
| NAT64 `[64:ff9b::7f00:1]` | **reached** | **reached** | blocked |
| axios reads `HTTP_PROXY` (target: a name that resolves to `169.254.169.254`) | **reached** | **reached** | blocked |

The proxy row is about where the check belongs. axios reads `HTTP_PROXY` by itself; with a proxy, the connection the application makes is the one to the proxy, and the request to the target is made by the proxy. Restricting destinations behind a proxy is the proxy's job (its egress rules), or the application resolves and checks the target itself and hands the proxy the checked address, not the name: a proxy given the name resolves it again, and that is check-then-fetch once more. The target in this row is a name that resolves to `169.254.169.254`: the string check sees letters, and the hook is not called at all: the proxy is an address literal here, and Node calls `lookup` only for names (without the proxy, the same hook refused the name `localtest.me` in the first table). net-guard's `createGuardedAxios` fixes `proxy: false` (a request cannot set another), so the check stays on the target; that is a configuration choice and only fits applications that do not need a proxy. If your egress proxy is where destinations are enforced, `proxy: false` routes around it: use [`createGuardedProxyAgents`](#lookup-http2-and-proxies) instead. The target is checked first, and the proxy receives `CONNECT` to the checked address, which has its own operational cost (see [Guarantees and limits](#guarantees-and-limits)).

### Other packages for the same job (not measured here)

These check the address at connection time too, for `fetch`/undici or by patching clients; the harness above does not run them, and the cells come from their READMEs and npm metadata (downloads in the month to 2026-12-06):

| Package | What it covers (its README) | Where it is ahead of net-guard |
|---|---|---|
| [`guarded-fetch`](https://github.com/vercel-labs/guarded-fetch) 0.3.0, Apache-2.0, 7.5 M/month | a `fetch` on undici: a preflight check plus the resolved IP re-validated inside the socket connect, every redirect hop re-checked, a 10 s cap on the whole chain, size caps in its JSON/text wrappers; exact trusted internal origins (`trustedOrigins`, which by its README bypass the IP and DNS checks: the developer sets them) | DNS through c-ares by default, as in net-guard and for the same reasons; request headers sanitized by default before any redirect (`Host`, `Cookie`, `X-Forwarded-*`, the cloud-metadata headers `Metadata`, `Metadata-Flavor`, `X-aws-ec2-metadata-token` and others), which net-guard leaves to you; host restriction lists with wildcards (`allowedHosts`: only these hosts, `*.` and `**.`); `opaqueErrors`, one generic message safe to show to the user; on a cross-origin redirect only `Accept`, `Accept-Encoding`, `Accept-Language`, `Content-Type`, `Content-Language`, `Content-Encoding` and `User-Agent` survive (net-guard drops `authorization`, `cookie`, `proxy-authorization`, `host` and what you list in `sensitiveHeaders`, so a custom API-key header crosses origins unless listed); Node ≥ 20.19 |
| [`@atproto-labs/fetch-node`](https://github.com/bluesky-social/atproto/tree/main/packages/internal/fetch-node) 0.6.1, MIT, 1.1 M/month | a safe `fetch` for Node 22+: IP addresses checked when connecting, redirects checked, HTTPS on 443, a 10 s timeout and a 512 KiB body cap by default | the same DNS design as net-guard (a `dns.Resolver` lookup by default, a `dns.lookup` limited to one call at a time on request, with that cost stated); own rules through `checkUrl`; Node 22 |
| [`ssrf-guard`](https://github.com/jonathanong/ssrf-guard) 2.2.0, MIT, 0.47 M/month | `validateUrl` returns the checked addresses for pinning; `safeFetch` resolves once, pins the addresses in an undici `Agent` and re-validates each redirect hop; the core runs in Cloudflare Workers | hands the checked addresses to the caller; a pure core for non-Node runtimes |
| [`@microsoft/antissrf`](https://github.com/microsoft/AntiSSRF) 1.0.0, MIT, 0.06 M/month | a policy and `http(s)` agents with DNS rebinding and redirect protection; the same library exists for .NET and Python | domain allowlists; one API across three languages |
| [Aikido Zen](https://github.com/AikidoSec/firewall-node) (`@aikidosec/firewall` 1.9.3), AGPL-3.0, 0.53 M/month | an in-app firewall that patches the clients at runtime; SSRF is one of the attacks it covers | nothing to wire into each client; Node ≥ 16 |
| [Smokescreen](https://github.com/stripe/smokescreen), network egress rules | an egress proxy with ACLs; network rules that block the metadata address or internal ranges | every client, language and child process at once, including the ones net-guard is not wired into |

What net-guard adds is one policy across `http(s)` agents (axios, got), undici and `fetch`, `http2.connect` and `CONNECT` tunnels, with the harness above as its evidence; it is new, has one maintainer and is pre-1.0 (514 downloads in the same window, which for it began at publication on 2026-11-21: 16 days). If your service uses only `fetch`, the packages above are the simpler choice; whatever you pick, egress rules at the network level belong next to it.

## Reproduce it yourself

`sh repro/run.sh` builds this checkout, installs the compared packages at the exact versions above (inside `repro/` only, no install scripts) and runs the comparison in a container without network; it exits non-zero if net-guard lets any vector through. What each script shows and the full output: [repro/README.md](./repro/README.md).

## What it does

- Decides whether a host, URL or address is public: every IPv4 form `inet_aton` accepts, IPv4-mapped and NAT64 IPv6, IPv6 zones, internal name zones, cloud metadata endpoints. [What counts as non-public](#what-counts-as-non-public)
- Enforces the decision when the connection is opened: `http`/`https` agents and a guarded `lookup` for `node:http(s)`, axios and got. [Agents](#agents-for-nodehttps-axios-and-got)
- An undici connector and dispatcher, and a safe `fetch` that re-checks every redirect and caps redirects, body size and total time. [undici and fetch](#undici-and-fetch)
- `http2.connect` and HTTP `CONNECT` proxies that receive the already-checked address, so the proxy never resolves the name. [`lookup`, http2 and proxies](#lookup-http2-and-proxies)
- The whole process in one call: the built-in `fetch`, `undici.fetch` and `http`/`https` requests without an agent go through the guard, and the call proves it with one refused probe per client. [The whole process](#the-whole-process)
- DNS that does not starve the process: c-ares by default, or the system resolver behind a process-wide cap. [Resolver choice](#resolver-choice)
- Exact allow rules for the application's own internal origins, each pinned to the addresses its name may resolve to. [Allow rules](#allow-rules)
- An `onBlocked` audit hook and per-stage counters. [Audit and metrics](#audit-and-metrics)
- Fails closed: an unparseable address, a resolver failure or an empty DNS answer is a refusal. [Failure behavior](#failure-behavior)

## Contents

- [Background](#background)
- [Requirements](#requirements)
- [Checking a value before the request](#checking-a-value-before-the-request)
- [What counts as non-public](#what-counts-as-non-public)
- [Usage and API](#usage-and-api)
- [Performance](#performance)
- [Guarantees and limits](#guarantees-and-limits)
- [Failure behavior](#failure-behavior)
- [Compatibility](#compatibility)
- [Testing and development](#testing-and-development)
- [Security](#security)

## Background

**SSRF protection for Node.js.** When your service fetches a URL that a user, a webhook configuration or a crawled page gave it, the destination must be a *public* address — not your Redis, not an admin panel on the internal network, not the outgoing proxy and not the cloud metadata service at `169.254.169.254`.

A hand-written check usually fails in one of these ways: it parses only canonical addresses (`0x7f.1`, `2130706433`, `0177.0.0.1`, `[::ffff:127.0.0.1]` all reach loopback through libcurl and Node), it checks the name but the client connects to a different DNS answer (DNS rebinding), it checks the first URL but not the redirect to `http://169.254.169.254/`, or it protects the `lookup` while address literals connect without one. This package decides publicity in one place and enforces it **at connection time** in every common client:

- **checks** — `nonPublicHostReason`, `nonPublicUrlReason`, `nonPublicResolvedReason`, `isBlockedIp`;
- **enforcement** — guarded `http`/`https` agents, a guarded `lookup`, an undici connector and dispatcher, a safe `fetch` (every redirect re-checked, body/time/redirect caps), guarded axios and got instances that refuse per-request options going around the agents, `http2.connect`, and HTTP `CONNECT` proxies that receive the already-checked address;
- **DNS that does not starve the process** — c-ares by default (sockets in the event loop; a timeout really cancels the query), or the system resolver behind a process-wide concurrency cap;
- **audit** — an `onBlocked` hook and per-stage counters.

When in doubt it refuses: an unparseable address, a resolver failure, an empty DNS answer, an address outside the IPv6 global unicast space.

The package is stricter than a hand-written check on `node:net` `BlockList` that rejects only `localhost` by name form: names without a dot, internal zones and forms such as `0x7f.1` / `2130706433` are refused by form, not only after DNS. When you switch from such a check, run your end-to-end tests before rollout.

## Requirements

| Requirement | |
|---|---|
| Node.js | ≥ 24 |
| `undici` | `^7.10.0 \|\| ^8.0.0`, optional peer. The package never imports it: you pass the module in, so there is no runtime dependency at all. With Node's built-in `fetch`, install the undici major Node bundles or an older one (Node 24: undici 7) |

The package is CommonJS with type declarations; it loads from ESM too.

## Checking a value before the request

```ts
import { get } from 'node:https';
import {
  createGuardedAgents,
  isBlockedIp,
  nonPublicHostReason,
  nonPublicResolvedReason,
  nonPublicUrlReason,
} from '@hoshinotatsuya/net-guard';
```

```ts
export async function validateUserInput(url: string, host: string): Promise<void> {
  console.log(nonPublicUrlReason(url)); // scheme, port and host of the whole URL; null = allowed
  console.log(nonPublicHostReason('0x7f.1')); // the reason text: 127.0.0.1 is not public
  console.log(nonPublicHostReason('example.com')); // null
  console.log(await nonPublicResolvedReason(host)); // checks EVERY address from DNS; a DNS failure is a refusal
}
```

All snippets in this README are excerpts from [`examples/`](./examples), which `pnpm run typecheck` compiles against the package source; a test (`src/readme-examples.spec.ts`) fails if a snippet here stops matching them.

Clients: `node:http(s)` — `createGuardedAgents`; undici and `fetch` — `createGuardedDispatcher` / `createGuardedConnect` / `createSafeFetch`; axios — `createGuardedAxios`; got — `createGuardedGot`; `node:http2` — `createGuardedHttp2Connect`; behind an HTTP proxy — `createGuardedProxyAgents` or `proxy` on the undici connector.

## What counts as non-public

| | Refused |
|---|---|
| IPv4 | `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.88.99/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4`, and Azure WireServer `168.63.129.16/32` (`BLOCKED_IPV4_SUBNETS`) |
| IPv6 | everything outside global unicast `2000::/3`, plus `::/96`, `::ffff:0:0:0/96`, `64:ff9b:1::/48`, `100::/64`, `2001::/23`, `2001:db8::/32`, `2002::/16`, `3fff::/20`, `5f00::/16`, `fc00::/7`, `fe80::/10`, `fec0::/10`, `ff00::/8` (`BLOCKED_IPV6_SUBNETS`). IPv4-mapped (`::ffff:a.b.c.d`) and NAT64 (`64:ff9b::/96`, plus your `extraNat64Prefixes`) are judged by the embedded IPv4: an AWS NAT gateway translates `64:ff9b::/96` to IPv4 services in the same or a connected VPC ([AWS documentation](https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-nat64-dns64.html)), so `64:ff9b::a00:5` is refused like `10.0.0.5`. A zone (`fe80::1%eth0`) is parsed; `isBlockedIp` always refuses an address with a zone |
| address forms | every form libcurl/`inet_aton` accept: hex (`0x7f.1`), a single number (`2130706433`), short (`127.1`), trailing dot; an octet with a leading zero (`012.0.0.1`, octal for libcurl) is unparseable and therefore refused |
| names | names without a dot, `localhost`, `*.localhost`, `*.local`, `*.internal`, `*.localdomain`, `*.home.arpa`, `*.lan`, `*.corp`, `*.home`, `*.svc` (Kubernetes service names written short: `billing.prod.svc`; `svc` is not a delegated top-level domain), `metadata.tencentyun.com` (`BLOCKED_NAME_SUFFIXES`) — refused before DNS; any other name is refused if **any** of its DNS answers is non-public |
| ports and schemes | by default only ports 80 and 443 and schemes `http:`/`https:` (agents, connector, http2, proxy, safe fetch, URL checks); at connect time a port outside 1–65535 and any scheme other than `http:`/`https:` (http2 takes any URL) are refused also with `allowedPorts: 'any'` |
| credentials in a URL | `user:pass@` (or only a user or a password) before the host is refused by the URL checks and the safe fetch, stage `userinfo` |
| unix sockets | a `socketPath` in client options is refused; `path`, `socketPath` or `socket` in `createGuardedHttp2Connect` session options is refused |

`CLOUD_METADATA_ENDPOINTS` lists the metadata services of AWS, GCP, Azure, Yandex Cloud, Alibaba, Oracle, DigitalOcean, Tencent and OpenStack (names, IPv4, IPv6); a test checks that the built-in policy closes every entry. For that, Azure WireServer `168.63.129.16/32` (a public range) and the name `metadata.tencentyun.com` (a public zone, link-local inside the cloud) are in the built-in lists. All exported lists are frozen.

**Your own rules** only narrow, never open: `extraBlockedSubnets` (CIDR, IPv4 and IPv6 mixed), `extraBlockedNameSuffixes` (zones; Unicode → punycode, `.Corp.Example.` → `corp.example`), `extraNat64Prefixes` (exactly `/96`). An IPv4 subnet also applies to the embedded IPv4 (`::ffff:a.b.c.d`, NAT64); an IPv6 subnet also applies to those prefixes themselves (`::ffff:0:0/96` closes every mapped address). A typo (no prefix length, prefix longer than the address, `*.corp`, an empty zone, garbage after the prefix) throws instead of silently dropping the rule. These options are accepted by every function and factory below. Opening an exact origin is a separate mechanism: [allow rules](#allow-rules).

## Usage and API

### Checks

| Function | Returns | Notes |
|---|---|---|
| `nonPublicHostReason(host, options?)` | reason `string` or `null` | form of the host only, no DNS: literals, names, zones. `allowPort: true` strips a port (`example.com:8080`, `[::1]:443`); `false` refuses a port in any form; unset — a port on a name or IPv4 is refused, `[IPv6]:port` is stripped |
| `nonPublicUrlReason(url, options?)` | reason or `null` | scheme (`allowedSchemes`), port (`allowedPorts`, `'any'` to skip), host form. A URL with credentials (`user:pass@`) is a reason (stage `userinfo`). An unparseable URL is a reason, not an exception |
| `nonPublicResolvedReason(host, lookup?, options?)` | `Promise<reason \| null>` | the host form, then **every** address from DNS. Resolver failure, timeout (`lookupTimeoutMs`, default 10 s) and an empty answer are reasons. Does not close DNS rebinding by itself — use an agent or connector for the connection |
| `isBlockedIp(address, policy?)` | `boolean` | for an address you already have: `socket.remoteAddress`, libcurl's `PRIMARY_IP`. Unparseable → `true` |

The reasons are human-readable texts (in English, e.g. `address 127.0.0.1 is not public`); for decisions compare with `null`.

Host details: a bare IPv6 address never carries a port (`::1:443` is an address). A port outside 1–65535, an empty port (`[::1]:`) and garbage after the bracket are refused. A zone on a global IPv6 address is a non-standard form and is refused with its own reason.

### Agents for `node:http(s)`, axios and got

`createGuardedHttpAgent(options?)`, `createGuardedHttpsAgent(options?)`, `createGuardedAgents(options?)` → `{ http, https }`. Options are the usual `http.Agent`/`https.Agent` options plus the guard options: policy, `allowedPorts` (default `[80, 443]`, or `'any'`), `resolver` (`'c-ares'` default or `'system'`), `resolve` (your own resolver), `lookupTimeoutMs`, `onBlocked`, and [`allow` with `onAllowedByRule`](#allow-rules). Address literals are checked in `createConnection` (Node connects literals without `lookup`), names through the guarded `lookup`; a `lookup` in request options cannot replace it. Node's own proxy setting `proxyEnv` (Node 24.5+) is an exception at creation: with it Node sends the request to the proxy with the target as a string, so neither `createConnection` nor `lookup` would see the target (a name resolving to `127.0.0.1` went through before 0.10.0); for a proxy use `createGuardedProxyAgents`. A refusal is an `'error'` on the request with `BlockedDestinationError`; no socket is created. Use the **pair**: clients pick the agent by the target's protocol, and a redirect to `http://` would otherwise leave through the global agent.

Why an agent and not only `new http.Agent({ lookup: guardedLookup })`: for `http://169.254.169.254/` and `http://127.0.0.1/` `net` connects without calling `lookup`, and the request goes out (checked against a server on 127.0.0.1: status 200 and one connection). For undici the same holds: `connect.lookup: guardedLookup` alone lets a literal and a redirect to a literal through — use `createGuardedConnect(buildConnector)`.

```ts
// axios: an instance that connects only through the guarded agents, whatever a request passes.
export const api = createGuardedAxios(
  axios,
  { ...policy, timeoutMs: 10_000 },
  { baseURL: 'https://api.example.com' },
);
```

axios and got take every setting per request as well, so a settings object with guarded agents is a default that one request can drop: with axios 1.21.1, `httpVersion: 2`, another or a `null` agent, `adapter: 'fetch'` or a `proxy` on a single request reached a server on `127.0.0.1` through `axios.create(settings)`, and with got another agent, `http2: true` without the https agent or `h2session` did the same through `got.extend(settings)` (the table below). So the package builds the instance itself and checks the request at the last point the client lets it see:

- `createGuardedAxios(axios, options?, config?)` → an axios instance (it calls `axios.create`; the module or an instance of yours). Fixed: the guarded `httpAgent`/`httpsAgent` (one guard for both), `proxy: false`, `httpVersion: 1`, `adapter: 'http'`; `config` is the rest (`baseURL`, `headers`, ...), and a fixed key in it is an exception. The ceilings `maxRedirects`, `maxContentLength`/`maxBodyLength` and `timeout` come from `options` and are defaults, not part of the guard: a value in `config` or in a request replaces them (the address of every connection is checked either way). Each request is checked after every interceptor and transform (the check is the last `transformRequest`, whose `this` is the config axios hands to its adapter), each redirect hop after your `beforeRedirect` (the agents, `socketPath` and the modules follow-redirects makes the hop with, `nativeProtocols`), and `instance.create()` returns a guarded child. The interceptor that appends the check is not one registered with `use`: the request manager's `forEach` hands it to axios before and after yours, so `clear()`, `eject()`, a new `handlers` array or `transitional.legacyInterceptorReqResOrdering: false` (a later interceptor then runs after the guard's and can replace the transform list) do not remove it, and `instance.interceptors.request` cannot be replaced. A request that would connect around the agents is refused before connecting with `ERR_NET_GUARD_CLIENT_OPTION`: another agent (`null` and `false` mean Node's global agent), `proxy` other than `false` (an object, or `null`/`undefined`, with which axios reads `HTTP_PROXY`: the proxy would get the target unchecked; use `createGuardedProxyAgents`), `httpVersion: 2` or anything but the number or string `1` (axios opens its own http2 session; use `createGuardedHttp2Connect`), another `adapter`, `transport`, `socketPath`. `lookup` and `family` pass: the agent resolves every connection with its own lookup. axios's `timeout` is not a total ceiling like `timeoutMs` of the safe fetch: a timer up to the response head (across redirects), then a socket idle timeout, so a body that trickles in is not capped in total; pass `signal: AbortSignal.timeout(ms)` per request for that. `maxContentLength` caps streamed responses (`responseType: 'stream'`) too in axios 1.21.1 (its source says older releases applied it only to buffered ones). The agents connect only `http:` and `https:` (axios and follow-redirects refuse other protocols, `data:` is decoded locally), so there is no `allowedSchemes` to pass.
- `createGuardedGot(got, options?, defaults?)` → a got instance (it calls `got.extend`; got is ESM-only, so pass the `got` you import). It sets got's `request` option to a function that connects only through the guarded agent of the URL's protocol; got calls it with the native options after every hook, on every redirect and retry, so another agent, `agent: { http: false }` or none, `createConnection`, a unix socket and `h2session` are refused there with `ERR_NET_GUARD_CLIENT_OPTION` (got's `cache` option calls the function as `(options, callback)`, the other form `http.request` takes; it is checked the same way), and `http2: true` never reaches got's own http2 pool (got 16 sends the request through the https agent over HTTP/1.1; got 13 passes all its agents and is refused). A request or hook that replaces `request` itself is refused by a `beforeRequest` check the guard keeps last in the list. Also fixed: `http2: false`; `defaults` is the rest (`prefixUrl`, `headers`, `hooks`, `retry`, ...), and `agent`, `request`, `http2: true`, `h2session` or `createConnection` in it is an exception. The ceilings `maxRedirects` and `timeout.request` come from `options` and win over `defaults`, but a request can change them: they are defaults, not part of the guard. `timeout.request` (from `timeoutMs`) is one timer per attempt, measured with 600 ms against a loopback server: got 16.2.0 counts every redirect hop and the body in it (two hops of 400 ms: `ETIMEDOUT` at 606 ms; a body trickling for 1.2 s: at 603 ms, also read as a stream); got 13.0.0 restarts it on each redirect (the two hops answered after 806 ms) and counts the body. got retries a timed-out GET (twice by default, with a pause): the trickling body failed only after 4.9 s, so for a total ceiling pass `retry: { limit: 0 }` in `defaults`. got has no body size cap: read an untrusted body as a stream with your own counter, or use `createSafeFetch`.
- Both build one guard for the pair of agents (`createGuardedAgents`): the policy and the rules are compiled once. Code you hand to the client (an interceptor, a hook, a transform) runs with your application's rights: the guard re-checks what it leaves in the options at the points above, but code that opens its own socket is outside any client wrapper.

Every per-request option that could open a connection around the agents, tried against loopback servers by [`scripts/client-options-probe.mjs`](./scripts/client-options-probe.mjs) (part of `scripts/consumer-matrix.sh`; Node 24.22.1, 2026-12-08). "reached the server" means a server the guard must refuse saw a connection or served a request; "passes" means the option is accepted because the agent still decides:

| client | per-request option (or code a request passes) | settings object (0.10.0): axios 1.21.1, got 16.2.0 | settings object: got 13.0.0 | `createGuardedAxios` / `createGuardedGot` |
|---|---|---|---|---|
| axios | (none): GET the loopback server | refused by the agent | — | passes; the agent refuses the target |
| axios | httpVersion: 2 | **reached the server** | — | refused before connecting |
| axios | httpVersion: 2, http2Options: { rejectUnauthorized: false } (https) | **reached the server** | — | refused before connecting |
| axios | httpAgent: new http.Agent() | **reached the server** | — | refused before connecting |
| axios | httpsAgent: new https.Agent() | **reached the server** | — | refused before connecting |
| axios | httpAgent: undefined | refused by the agent | — | passes; the agent refuses the target |
| axios | httpAgent: null | **reached the server** | — | refused before connecting |
| axios | httpAgent: false | **reached the server** | — | refused before connecting |
| axios | transport: node:http | refused by the agent | — | refused before connecting |
| axios | adapter: "fetch" | **reached the server** | — | refused before connecting |
| axios | adapter: a function | **reached the server** | — | refused before connecting |
| axios | socketPath | refused by the agent | — | refused before connecting |
| axios | lookup: answers 127.0.0.1 for a name the guard cannot resolve | refused: the agent's own lookup (`ENOTFOUND`) | — | passes; the agent resolves with its own lookup (`ENOTFOUND`) |
| axios | family: 4 (localhost) | refused by the agent | — | passes; the agent refuses the target |
| axios | proxy: { host: <allowed host> } | **reached the server** | — | refused before connecting |
| axios | proxy: null + HTTP_PROXY=<allowed host> | **reached the server** | — | refused before connecting |
| axios | maxRedirects: 0 | refused by the agent | — | passes; the agent refuses the target |
| axios | redirect allowed -> victim (maxRedirects default) | refused by the agent | — | passes; the agent refuses the target |
| axios | maxRedirects: 20, redirect allowed -> victim | refused by the agent | — | passes; the agent refuses the target |
| axios | beforeRedirect replaces agents.http | **reached the server** | — | refused before connecting |
| axios | beforeRedirect sets socketPath | refused by the agent | — | refused before connecting |
| axios | transformRequest sets this.httpAgent | **reached the server** | — | refused before connecting |
| axios | transformRequest sets this.adapter = "fetch" | **reached the server** | — | refused before connecting |
| axios | request interceptor sets httpAgent | **reached the server** | — | refused before connecting |
| axios | instance.create({}) child, httpVersion: 2 | **reached the server** | — | refused before connecting |
| axios | instance.defaults.httpAgent replaced | **reached the server** | — | refused before connecting |
| axios | httpVersion: an object whose valueOf answers 1, then 2 | refused by the agent | — | refused before connecting |
| axios | beforeRedirect replaces nativeProtocols (a module that ignores the agent) | **reached the server** | — | refused before connecting |
| axios | interceptors.request.clear(), then httpAgent | **reached the server** | — | refused before connecting |
| axios | interceptors.request.eject(0), then httpVersion: 2 | **reached the server** | — | refused before connecting |
| axios | interceptors.request.handlers = [], then adapter: "fetch" | **reached the server** | — | refused before connecting |
| axios | interceptors.request replaced by a new manager, then httpVersion: 2 | **reached the server** | — | refused before connecting (the assignment throws) |
| axios | legacyInterceptorReqResOrdering: false + a later interceptor replaces transformRequest, sets adapter: "fetch" | **reached the server** | — | refused before connecting |
| got | (none): GET the loopback server | refused by the agent | refused by the agent | passes; the agent refuses the target |
| got | http2: true (https) | refused by the agent | **reached the server** | passes; the agent refuses the target (got 13: refused before connecting) |
| got | http2: true, agent: { https: undefined } | **reached the server** | **reached the server** | refused before connecting |
| got | http2: true, agent: { https: undefined, http2: undefined } | **reached the server** | **reached the server** | refused before connecting |
| got | agent: { http: new http.Agent() } | **reached the server** | **reached the server** | refused before connecting |
| got | agent: { http: undefined } | **reached the server** | **reached the server** | refused before connecting |
| got | agent: { http: false } | **reached the server** | got error (`agent: false` refused by got 13) | refused before connecting (got 13: got 13 refuses it itself) |
| got | request: http.request | refused by the agent | refused by the agent | refused before connecting |
| got | createConnection: net.connect | refused by the agent | refused by the agent | refused before connecting |
| got | dnsLookup: answers 127.0.0.1 for a name the guard cannot resolve | refused: the agent's own lookup (`ENOTFOUND`) | refused: the agent's own lookup (`ENOTFOUND`) | passes; the agent resolves with its own lookup (`ENOTFOUND`) |
| got | dnsCache: true (localhost) | refused by the agent | refused by the agent | passes; the agent refuses the target |
| got | dnsLookupIpVersion: 4 (localhost) | refused by the agent | refused by the agent | passes; the agent refuses the target |
| got | enableUnixSockets + unix: URL | refused by the agent | refused by the agent | refused before connecting |
| got | h2session: a session the caller opened | **reached the server** | **reached the server** | refused before connecting |
| got | hooks.beforeRequest replaces agent | **reached the server** | **reached the server** | refused before connecting |
| got | hooks.beforeRequest sets request | refused by the agent | refused by the agent | refused before connecting |
| got | redirect allowed -> victim | refused by the agent | refused by the agent | passes; the agent refuses the target |
| got | maxRedirects: 20, redirect allowed -> victim | refused by the agent | refused by the agent | passes; the agent refuses the target |
| got | hooks.beforeRedirect replaces agent | **reached the server** | **reached the server** | refused before connecting |
| got | got.extend({ agent }) child | **reached the server** | **reached the server** | refused before connecting |
| got | got.extend({ request }) child | refused by the agent | refused by the agent | refused before connecting |
| got | cache: new Map() | refused by the agent | refused by the agent | passes; the agent refuses the target |
| got | cache: new Map(), agent: { http: new http.Agent() } | **reached the server** | **reached the server** | refused before connecting |
| axios | NODE_USE_ENV_PROXY=1 + HTTP_PROXY (env) | refused by the agent | — | passes; the agent refuses the target |
| got | NODE_USE_ENV_PROXY=1 + HTTP_PROXY (env) | refused by the agent | refused by the agent | passes; the agent refuses the target |

- Limits: `maxRedirects` (5), `maxResponseBytes` (10 MiB), `timeoutMs` (30 s) — `NET_GUARD_DEFAULTS`.

### undici and fetch

```ts
// Every connection of this Agent is checked, the first one and after each redirect.
const dispatcher = createGuardedDispatcher(undici, { agent: { keepAliveTimeout: 10_000 } });

// Redirects (≤ 5), body size (≤ 10 MiB) and total time (≤ 30 s) are capped; credentials do not follow
// a redirect to another origin.
const safeFetch = createSafeFetch({ dispatcher, fetch: undici.fetch, sensitiveHeaders: ['x-api-key'] });

export async function download(url: string): Promise<string | null> {
  try {
    const response = await safeFetch(url);
    return await response.text();
  } catch (error) {
    // URL checks (first URL and every redirect) throw BlockedDestinationError; a refused connection (a name that
    // resolves to an internal address) arrives as fetch's TypeError with the BlockedDestinationError in `cause`.
    const blocked = error instanceof BlockedDestinationError ? error : (error as { cause?: unknown }).cause;
    if (blocked instanceof BlockedDestinationError) {
      return null; // blocked.stage: host | address | empty-answer | port | scheme | socket-path
    }
    if ((error as { code?: unknown }).code === NET_GUARD_ERROR_CODE.responseTooLarge) {
      return null;
    }
    throw error;
  }
}
```

- `createGuardedDispatcher(undici, { agent?, connect?, proxy?, proxyConnectTimeoutMs?, ...guard })` → an `undici.Agent` with the guarded connector (`agent.connect` is rejected — the connector is ours).
- `createGuardedConnect(buildConnector, options?)` → a connector for your own `Agent`: checks the host of **every** connection (the first one and after each redirect) before the socket; `connect.socketPath` is rejected.
- Node's built-in `fetch` takes the same dispatcher: `fetch(url, { dispatcher })`, and `createSafeFetch({ dispatcher })` without `fetch` uses it. The dispatcher still comes from the `undici` package, and the built-in `fetch` accepts an `Agent` only from the undici major bundled with Node or an older one: Node 24 bundles undici 7 and refuses an undici 8 `Agent` with `UND_ERR_INVALID_ARG` (any `Agent`, guarded or not); Node 26 bundles undici 8 and takes both. [`src/global-fetch.spec.ts`](./src/global-fetch.spec.ts) and the consumer matrix check this. For the whole process use [`installProcessGuard`](#the-whole-process): `undici.setGlobalDispatcher` alone left Node 26's built-in `fetch` unguarded, without an error, with undici 7. Under Jest the refusal reaches the test as a plain `Error` with the guard's text in `cause` (the built-in `fetch` lives in another realm); in a normal process `cause` is the `BlockedDestinationError`.
- `createSafeFetch({ dispatcher, fetch?, maxRedirects, maxResponseBytes, timeoutMs, allowedPorts, allowedSchemes, sensitiveHeaders, onBlocked, ...policy })` → `(input, init?) => Promise<Response>`. `dispatcher` is **required** and must come from `createGuardedDispatcher` (or its `compose()`, which keeps the guard): the URL check sees only the host form, while names resolving to internal addresses and DNS rebinding are closed by the connector. Any other dispatcher (a plain `undici.Agent`, an `Agent` around `createGuardedConnect` built by hand, a `RetryAgent` or `ProxyAgent` around the guarded one) is an exception at creation; before 0.11.0 it was accepted, and only the URL syntax was checked. The mark is a `Symbol.for` key, so a dispatcher from another copy of net-guard ≥ 0.11.0 in the process is recognised. Input that throws before the request (an unparseable URL, a bad header, a signal that is not an `AbortSignal`) leaves no timer behind. Every redirect is checked before it is followed; `authorization`, `cookie`, `proxy-authorization`, `host` and your `sensitiveHeaders` do not go to another origin; 303, and POST on 301/302, become GET without a body; the body is capped by `content-length` and while reading (the source is cancelled); the total time includes redirects and reading the body; responses without a body (204, 205, 304, HEAD) are handled before the size check. Errors: `BlockedDestinationError`, `ERR_NET_GUARD_TOO_MANY_REDIRECTS`, `ERR_NET_GUARD_RESPONSE_TOO_LARGE`, `ERR_NET_GUARD_FETCH_TIMEOUT`.

### `lookup`, http2 and proxies

- `guardedLookup` / `createGuardedLookup(options?)` — the `dns.lookup` shape (callback, `all`, `family`, `hints`, `order`): resolves the name to **all** addresses and fails with `BlockedDestinationError` if any is non-public, so the client connects exactly to the checked answer. Alone it does not protect against address literals — prefer the agents and the connector.
- `createGuardedHttp2Connect(options?)` → an `http2.connect` replacement (`node:http2` bypasses `http(s)` agents). A forbidden host form, literal or port throws from the call; a name resolving to an internal address emits `'error'` on the session.
- `createGuardedProxyAgents({ proxy, proxyConnectTimeoutMs = 10 000, ...agentOptions })` → `{ http, https }` for `node:http(s)`, axios, got; for undici pass `proxy` to the connector or dispatcher. With a proxy, the connection the application makes is the one to the **proxy**, and the request to the target is made by the proxy: restricting destinations there is the proxy's job (its egress rules), or the application resolves and checks the target itself and hands the proxy the checked address, not the name (a proxy given the name resolves it again). These agents do the latter: the target is checked as usual and the proxy receives `CONNECT <checked address literal>:<port>` — it never resolves the name, so DNS rebinding between check and connection is closed; TLS to the target runs inside the tunnel with SNI. Proxy credentials go in the URL (`http://user:pass@proxy:3128`); a user or a password alone is enough (`http://:token@proxy:3128` sends `Proxy-Authorization: Basic` of `:token`, as curl and Node's own proxy support do; undici's `ProxyAgent` sends nothing unless both are set). A proxy answer head longer than 16 KiB is refused however it is split into packets. Plain HTTP also goes through a tunnel (`CONNECT address:80`); a proxy that allows `CONNECT` only to 443 refuses it, and that is `ERR_NET_GUARD_PROXY_TUNNEL_FAILED`, not a bypass. Two operational consequences of sending the address instead of the name: proxy rules matched against the host name in the request do not see one ([Smokescreen](https://github.com/stripe/smokescreen)'s ACL, for example, applies only to host names as they appear in the request), and the application has to resolve external names itself, so in a network where only the proxy can resolve them the guarded lookup fails and the request is refused.

```ts
// node:http2 bypasses http(s) agents: use the guarded connect.
const connect = createGuardedHttp2Connect({ ...policy, allowedPorts: [443, 8443] });
export const openSession = (authority: string) => connect(authority);

// Behind an HTTP proxy: the target is checked, the proxy gets CONNECT to the checked address literal.
export const proxied = createGuardedProxyAgents({ proxy: 'http://proxy.example:3128', ...policy });
```

### The whole process

- `installProcessGuard(undici, options?)` → a promise of `{ dispatcher, agents: { http, https }, restore() }`. It puts the guard in front of the clients that take a process-wide default: Node's built-in `fetch` and `undici.fetch` without a `dispatcher` (the global dispatcher), and `http`/`https` requests without an agent (`http.globalAgent`, `https.globalAgent`). Then it proves it: one request per client to `0.0.0.1`–`0.0.0.4` (`0.0.0.0/8`, which the policy always refuses and no allow rule can name) must be refused by the guard; if any is not, everything is put back and the promise rejects with `ERR_NET_GUARD_PROCESS_GUARD_UNVERIFIED`. The options are those of the agents and the dispatcher (`allow`, `extraBlocked*`, `allowedPorts`, `resolver`, `onBlocked`, ...).
- Why not `undici.setGlobalDispatcher(createGuardedDispatcher(undici))` alone: the dispatcher lives in global slots, and Node's built-in `fetch` reads a different one per major. Measured on 2026-12-14: Node 24.22.1 (bundled undici 7.30.1) reads the first slot, Node 26.13.1 (bundled undici 8.12.4) the second; the undici package 7.10.0 writes only the first, so on Node 26 its `setGlobalDispatcher` left the built-in `fetch` unguarded, without an error; the package 8.12.4 writes both (the first with its `Dispatcher1Wrapper`), 8.0.0 only the second, which leaves Node 24's built-in `fetch` unguarded. `installProcessGuard` fills whatever the package left out (the package's own wrapper for the first slot when it has one); it writes both slots in this realm and in the realm the built-in `fetch` comes from (under Jest that is the main realm, not the test's context), and the probes decide.
- Every request of the process now goes through the policy, the application's own calls to internal services too: give them allow rules. It replaces the global dispatcher and the global agents, so `NODE_USE_ENV_PROXY` and `HTTP_PROXY` no longer apply to them; behind a proxy, wire `createGuardedProxyAgents` or a dispatcher with `proxy` yourself. Install it at startup, before other modules keep a reference to a global agent. Not covered: a library with its own agent or sockets, `tls.connect`, `http2.connect`, child processes. The probe refusals count in `netGuardStats()` (one per client) and do not reach your `onBlocked`. `restore()` puts back the previous slots and agents; it does not close the guard's dispatcher and agents.
- Checked by [`src/install-process-guard.spec.ts`](./src/install-process-guard.spec.ts) (Node 24, undici 7.10.0) and by the consumer matrix in a plain process on Node 24.22.1 and 26.13.1 with undici 7.10.0, 7.30.2, 8.0.0 and 8.12.4: the built-in `fetch`, `undici.fetch`, `http.get` and `https.get` without an agent each refuse `127.0.0.1`, and `restore()` brings the unguarded control back.

```ts
import { createAllowRules, installProcessGuard, type ProcessGuard } from '@hoshinotatsuya/net-guard';
import * as undici from 'undici';

// Call it at startup, before other modules keep a reference to a global agent. It rejects, and
// leaves nothing installed, if any of those clients still connects without the guard.
export function guardTheProcess(): Promise<ProcessGuard<undici.Agent>> {
  return installProcessGuard(undici, {
    // The application's own calls to an internal service go through the policy too.
    allow: createAllowRules([
      { origin: 'https://billing.internal:8443', addresses: ['10.20.0.0/24'], label: 'billing' },
    ]),
  });
}
```

### Ports and schemes

`allowedPorts` (default `[80, 443]`, `'any'` to skip the check) applies to the agents, the undici connector, http2, the proxy, the safe fetch and `nonPublicUrlReason`; `allowedSchemes` (default `http:`/`https:`) applies to the URL checks; a scheme's default port comes from one table for the URL checks and `allow.match` (`ws:` 80, `wss:` 443; a scheme without one needs an explicit port in `allowedPorts`). At connect time the guard admits only `http:` and `https:` and a port from 1 to 65535, also with `'any'` (port `0` used to become the default port in the connectors, and `wss://` in http2 became plain TCP on port 80). SSRF to an internal port of a public address (Redis on :6379, a panel on :8080) is the same class as an internal address. An empty list is an exception, not "no restriction".

### Allow rules

An allow rule lets the application's own calls reach one internal origin that the policy refuses. It is a **pair**: the requested origin (scheme, host, port) AND the addresses the host may resolve to. Both are checked at connect time, on the DNS answer the socket connects to:

- **another name pointed at an allowed address is not admitted by the rule:** with `models.internal` pinned to `10.20.0.0/24`, a name an attacker points at `10.20.0.7` is decided by the policy as before (refused, stage `address`). An allowed address is never a pass on its own;
- **the allowed name pointed elsewhere is refused:** if `models.internal` starts to resolve to `169.254.169.254`, or gains a second record outside the rule, the connection is refused with stage `rule-address`, on the next new connection (keep-alive reuses one already checked). An allowed name is never a pass on its own, and there is no fallback to "it is public, so fine".

```ts
const allow = createAllowRules([
  { origin: 'https://models.internal:8443', addresses: ['10.20.0.0/24'], label: 'models' },
  { origin: 'http://10.0.0.5:8080', label: 'legacy-billing' },
]);
// The application's own calls:
const internal = createGuardedDispatcher(undici, { allow, onAllowedByRule: (e) => log.debug(e) });
// User-supplied URLs: a separate dispatcher WITHOUT rules.
const userFetch = createSafeFetch({ dispatcher: createGuardedDispatcher(undici), fetch: undici.fetch });
```

- **Exact only.** `origin` is `http://` or `https://`, one host and an optional port (the scheme's default otherwise): no wildcards, no userinfo, path, query or fragment. `http:` and `https:` mean plain TCP and TLS, so `ws://` and `wss://` match them. The host is compared after the same canonicalization as every request (lower case, punycode, no trailing dot; `https://h` and `https://h:443` are one origin). The origin is exact text: whitespace, control characters and percent-encoding are refused, not trimmed or decoded; a name may differ from its canonical form only by letter case, one trailing dot, or Unicode instead of punycode (`ｍodels.internal` with a full-width letter is refused); a port has no leading zeros. An address literal must be written canonically (`127.0.0.1`, not `0x7f.1`; `[fd00::5]`, not `[FD00:0::5]`), passes the same checks as an entry of `addresses` (so `0.0.0.0` and `[::]`, which the OS connects to loopback, are refused), and takes no `addresses`: the literal is the address. A name origin needs them: IPs or CIDRs written canonically (`::1`, not `::0.0.0.1`; `/32`, not `/032`), **every** address of the answer must lie in them (IPv4-mapped and NAT64 answers are matched by their IPv4).
- **One object for every client.** Pass the same `createAllowRules(...)` result as `allow` to the agents (`createGuardedAgents`, `createGuardedAxios`, `createGuardedGot`), `createGuardedConnect`, `createGuardedDispatcher`, `createGuardedHttp2Connect` and `createGuardedProxyAgents` (there the rule applies to the tunnel target, never to the proxy). `createSafeFetch` takes the rules from its dispatcher (`createGuardedDispatcher` records them), so the URL check and the connector cannot disagree; a dispatcher built another way is an exception at creation. A bare `lookup` has no scheme or port, so `createGuardedLookup` throws on `allow`; so do the check-only functions (`nonPublicUrlReason`, `nonPublicHostReason`, `nonPublicResolvedReason`, `isBlockedIp`) and `createSafeFetch` given `allow` directly (it takes the rules from its dispatcher): an option a function cannot honour is an exception, not ignored. An object from another copy of the package in the same process is accepted and validated again.
- **Put rules on the application's own client, not on the client that fetches user-supplied URLs.** Every redirect is re-checked with the rules: a redirect from an allowed origin to anything else is decided by the policy, but a public page that redirects to an allowed origin is admitted, exactly as if the user had submitted that origin. On a client for user URLs, a rule means "users may reach this origin".
- **Precedence:** a rule overrides the built-in lists (`10.0.0.0/8`, `.internal`: that is what it is for) and `allowedPorts`, never the same client's own `extraBlocked*` settings: those are the operator's explicit "never", so a rule they cover is an exception at creation that names the rule, the entry as written and the way out (remove the rule, or narrow the entry). Silently letting either side win would be a guess.
- **A matched rule decides everything for its origin.** The built-in lists, `extraBlocked*` and `allowedPorts` are not consulted for it (the rule's port is admitted for that origin only); all other traffic is decided as without rules. A rule never carries header permissions: a redirect between two allowed origins still drops `authorization`, `cookie` and `sensitiveHeaders`.
- **Fails at construction, not on a request:** an unknown key (`adresses`), a malformed origin, a name without `addresses`, a literal with them, prefix length 0, host bits set (`10.20.0.5/24`), a range or literal containing an address it cannot mean (unspecified `0.0.0.0/8` and `::`, broadcast, multicast, IPv6 link-local), a range or literal overlapping an IPv6 form of IPv4 (mapped, SIIT `::ffff:0:0:0/96`, NAT64 `64:ff9b::/96` and local-use `64:ff9b:1::/48`, 6to4 `2002::/16`, Teredo `2001::/32`, IPv4-compatible `::/96` except `::1`), a duplicate origin or label, a label with control characters or invisible formatting (bidi overrides, zero-width), a getter or setter on a rule field or address (a rule is plain data, read once), a raw array passed as `allow`; a rule that the same client's `extraBlockedSubnets` (also written as IPv4-mapped or NAT64 subnets: they are compared as the IPv4 they hold), `extraBlockedNameSuffixes` or `extraNat64Prefixes` also forbid; in the safe fetch, a rule scheme outside `allowedSchemes`. Each message names the rule by index and label. `createAllowRules([])` is valid and admits nothing.
- **Cloud metadata only exactly:** a range that contains a `CLOUD_METADATA_ENDPOINTS` address (`169.254.0.0/16`) is a construction error; write `169.254.169.254/32` (or a literal origin) if you really mean it. The IPv6 forms that could carry a metadata IPv4 (NAT64, 6to4, Teredo) are refused as a whole, so a metadata address cannot enter a rule through them.
- **Internal names and the resolver:** a rule is about names you control, and the default resolver (`dns.Resolver` over c-ares: `resolve4`/`resolve6` queries) reads neither `/etc/hosts` nor `search` domains. Prefer the FQDN (`billing.ns.svc.cluster.local`, a name in the refused `.local` zone, which is what a rule is for); a dotless name usually resolves only with `resolver: 'system'` or your own `resolve`, and then depends on `resolv.conf`. `localhost` is not special to it: the default resolver sends `localhost` and `*.localhost` to the DNS server like any other name (c-ares 1.34.9 in Node 24.22.1: a server that never answers received the queries, and the lookups timed out), so a rule for `http://localhost:8080` works with it only where your DNS server answers `localhost`; for loopback write the literal origin (`http://127.0.0.1:8080`). Measured on a user-defined Docker network (Node 24.11, Docker's DNS on `127.0.0.11`): a compose-style dotless service name (`billing`) resolved and connected through a rule with c-ares too, because Docker's DNS answers the bare name; a short name that only the `search` list completes (`redis` with `search probe.test`, `ndots:5`, the shape of a Kubernetes pod) failed with c-ares (`ENOTFOUND`) and connected with `resolver: 'system'`, and its FQDN connected with both. In Kubernetes write the FQDN (`<service>.<namespace>.svc.cluster.local`); a URL check refuses the short `<service>.<namespace>.svc` form as a built-in zone.
- **Observability:** `onAllowedByRule({ rule, scheme, target, port, address, via })` fires once per admitted **TCP connection**, not per request: keep-alive and an http2 session reuse an admitted connection without calling it again, so count requests in your client (an exception in it becomes the warning `NET_GUARD_ON_ALLOWED_FAILED` and the connection proceeds); `netGuardStats().allowed` counts admissions by label, process-wide (rule sets that use the same label, for example two libraries in one process, add to one counter; pick distinct labels to keep them apart); a refusal by a rule's addresses has stage `rule-address`; `BlockedDestinationError.rule` and the event's `rule` name the rule, also on a near miss (the host is named by a rule with another scheme or port: the most common misconfiguration). `allow.match(url)` checks the requested side of a configured URL without DNS and returns the label or `null`.

What a rule admits and refuses is measured by the lab too: [repro/README.md](./repro/README.md), table "Allow rules".

### Resolver choice

| `resolver` | How | When |
|---|---|---|
| `'c-ares'` (default) | `dns.Resolver`: queries are sockets in the event loop, no libuv thread is used, a timeout cancels the query. Servers — `dns.getServers()` (your `dns.setServers()` applies) | default |
| `'system'` | `getaddrinfo` in the libuv pool, behind a process-wide cap one below the pool's slow-work quota (`floor((UV_THREADPOOL_SIZE + 1) / 2) - 1`, at least 1: 4 → 1, 8 → 3; for N slots set `UV_THREADPOOL_SIZE` to `2N + 1`), so at least one thread is always left to the rest of the process. Excess lookups wait in the package's queue (not in the pool) until `lookupTimeoutMs` and then fail with `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` ("never started"); more than 1024 waiting → the same code at once | names from `/etc/hosts`, nsswitch, mDNS or resolv.conf `search` domains — **c-ares reads none of them**. Only for names you control: the cap serialises net-guard's own lookups, so one name whose DNS never answers delays every other guarded lookup (see below) |
| `resolve` option | your function | your own DNS, tests without network |

Why it matters: a timeout around `dns.lookup` releases the *caller* but not the thread — `getaddrinfo` keeps running for seconds, and libuv gives it at most half the pool. The same queue serves name resolution for the whole process: the database driver, Redis, the cloud client. File I/O and `crypto` are not affected (they have their own quota).

Measured on 2026-12-14 (UTC) on net-guard 0.11.1 (this checkout after `pnpm build`), three runs of `NET_GUARD_BENCH_IMAGE=node:24.11.0-alpine sh scripts/bench-dns-docker.sh`: Node.js 24.11.0 on Alpine Linux (musl), a container without network, Docker Desktop 4.99.0 (Docker Engine 29.9.3) on macOS 27.0.1, Apple M4, with other work on the machine (load average about 5 on 10 cores). The script's default image, `node:24-bookworm-slim` (glibc), was not available locally and was not pulled for this run, so these are musl numbers. DNS is a server on 127.0.0.1 that never answers except for one legitimate name, `good.example` (the neighbour rows below), a 1 s timeout (`lookupTimeoutMs: 1000` for net-guard), default `UV_THREADPOOL_SIZE` (4, so the `'system'` cap is 1); each point is a fresh process. After the hung lookups have been refused, the script times an unrelated `dns.lookup('localhost')` in the same process. The baseline is the pattern net-guard replaces: a plain `dns.lookup` behind the same 1 s timeout, which releases the caller but not the libuv thread. Each cell is the range over the three runs:

| hung lookups | baseline: `dns.lookup` + 1 s timeout | through net-guard, c-ares (default) | through net-guard, `resolver: 'system'` |
|---|---|---|---|
| 0 | 15–27 ms | 13–14 ms | 12–13 ms |
| 1 | 8–13 ms | 13–15 ms | 4–7 ms |
| 2 | **3809–3814 ms** | 11–13 ms | 6–9 ms |
| 4 | **8815–8824 ms** | 14 ms | 7–8 ms |

Every hung lookup failed after 1001–1009 ms: with `ETIMEOUT` in the baseline and c-ares columns; with `resolver: 'system'` the first one got `ETIMEOUT` and the ones queued behind it `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY`, because they never got a slot. The baseline shows why the timeout is not enough: libuv gives `getaddrinfo` at most half the pool (2 of 4 threads), so one abandoned lookup leaves room, but two take every slot, and the unrelated `localhost` waited until the hung calls returned on their own, about 5 s after they started (with four, two rounds of two: about 10 s). Both net-guard columns stay in milliseconds for different reasons: c-ares does not use the pool at all, and `resolver: 'system'` lets at most one `getaddrinfo` into it (`netGuardStats().systemLookups` at the probe showed `inFlight: 1, waiting: 0` at 1, 2 and 4 hung lookups: one call still held one thread after its caller had left, and the cap kept the others out). Differences of a few milliseconds between cells are run-to-run noise. The same three runs on net-guard 0.10.0 (2026-12-07, a quieter machine) gave the same picture: 3814–3815 and 8811–8835 ms for the baseline at 2 and 4 hung lookups, 6–16 ms through net-guard.

The price of the `'system'` cap is paid by net-guard's own lookups. The `neighbour` rows look up one silent name first, then `good.example` through the **same** guarded lookup, 100 ms later (while the silent one is pending) and 1.2 s later (after its caller got the timeout); same three runs:

| lookup | the silent name | `good.example` 100 ms later | `good.example` 1.2 s later |
|---|---|---|---|
| baseline: `dns.lookup` + 1 s timeout | `ETIMEOUT` after 1002 ms | answered in 6–9 ms | answered in 1–2 ms |
| through net-guard, c-ares (default) | `ETIMEOUT` after 1003–1006 ms | answered in 1–2 ms | answered in 4 ms |
| through net-guard, `resolver: 'system'` | `ETIMEOUT` after 1004–1009 ms | **`ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` after 1002–1006 ms** | **`ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` after 1002–1006 ms** |

The slot that keeps the rest of the process fast is held until `getaddrinfo` gives up on the silent name (musl retries for several seconds), and every guarded lookup queued behind it fails, even after the first caller has left. The baseline answers the neighbour because libuv still has a second slot for it, which is exactly what two abandoned lookups take away in the table above. With c-ares the legitimate name is a separate query. So keep `'system'` for names you control, or raise `UV_THREADPOOL_SIZE` (8 threads → 3 slots), and resolve user-supplied URLs with c-ares.

Reproduce with `pnpm build && NET_GUARD_BENCH_IMAGE=node:24.11.0-alpine sh scripts/bench-dns-docker.sh` (needs docker; without the variable the script uses `node:24-bookworm-slim`). The baseline rows are labelled `baseline` and need no build. Exit code 1 means the unrelated lookup waited longer than 500 ms at least at one point through net-guard, or a c-ares neighbour lookup did not answer within 500 ms; an optional argument, the `dist` directory of another build, adds its rows labelled `before`. Every release on npm (0.7.2 onwards) resolves this way; since 0.7.0 `resolver: 'system'` makes excess lookups wait in the package's queue instead of refusing them at once.

- c-ares: one resolver per lookup (a c-ares cancel drops all queries of the resolver); finished ones are reused.
- `resolver: 'system'`: a slot is released on the **real** `getaddrinfo` answer, not on the timeout. The cap's counter is shared by all copies of the package in one process (a key in `globalThis`).
- `nonPublicResolvedReason` uses c-ares by default too (`resolver` in options); a `lookup` you pass as the second argument cannot be cancelled — the timeout only releases it.
- `netGuardStats().systemLookups` → `{ inFlight, limit, waiting, refused }`: how many `getaddrinfo` calls are in the pool now (including those whose caller already left), how many wait for a slot, how many were refused. Alert on `refused` growing and `waiting` above 0 for long: the cap is the price of keeping the rest of the process fast, and a cap of 1 is what the default pool of 4 allows (2 would take the whole slow-work quota, the 3.8 s row of the baseline above). Set `UV_THREADPOOL_SIZE` in the process environment. libuv reads it once, at the first use of its pool, and net-guard reads it once too, at the first system lookup (a `getaddrinfo`, itself a use of the pool), and keeps the cap; `netGuardStats()` before that shows what the environment would give. Measured on Node 24.22.1 with eight equal pool tasks: a value set in code in the body of an ESM entry (after its imports, this package included, were evaluated) took effect (8 threads), so reading it when the package loads would have been wrong; the same assignment after one `fs.readFile` did not (4 threads), so reading it on every lookup, as before 0.11.0, raised the cap without resizing the pool. What stays unseen: the pool started by other work and the variable changed after that, before the first system lookup. There is no start-up warning: the cap of 1 is the documented default, and a warning on a correct configuration would only teach people to ignore it.

### Audit and metrics

```ts
const onBlocked: OnBlocked = (event) => console.warn('blocked', event.stage, event.target, event.reason);

// Your own internal networks and zones on top of the built-in lists (they can only narrow).
const policy = {
  extraBlockedSubnets: ['10.200.0.0/16', '2a02:6b8:c00::/40'],
  extraBlockedNameSuffixes: ['corp.example'],
  onBlocked,
};
```

- `onBlocked(event)` — on every refusal by lookup, agents, connector, http2, proxy and safe fetch: `{ stage, target, reason, address, rule }`. An exception from the hook does not cancel the refusal; it becomes a process warning.
- `onAllowedByRule(event)` — on every new TCP connection an [allow rule](#allow-rules) admitted, not on every request (keep-alive and http2 sessions reuse it): `{ rule, scheme, target, port, address, via }`. For the operator log; an exception from the hook does not change the decision, it becomes the warning `NET_GUARD_ON_ALLOWED_FAILED`.
- `netGuardStats()` → `{ blocked: { [stage]: count }, allowed: { [rule label]: count }, systemLookups: { inFlight, limit, waiting, refused } }`. The `allowed` keys come only from `createAllowRules`, so they are bounded by your rules, not by traffic.
- `BlockedDestinationError` — `code` `ERR_NET_GUARD_BLOCKED_DESTINATION`, `hostname`, `reason`, `address` (the non-public DNS answer, if any), `stage` (`BLOCK_STAGE`: `host`, `address`, `empty-answer`, `port`, `scheme`, `userinfo`, `socket-path`, `rule-address`), `rule` (the allow rule involved: the one whose addresses the answer fell outside, or one naming the same host with another scheme or port; otherwise `undefined`). Compatible with `NodeJS.ErrnoException`, so sockets and HTTP clients pass it to `'error'` as is.
- **Do not return the message or `reason` to whoever supplied the URL.** They name the DNS answer (`name "hooks.example" resolves to the non-public address 10.1.2.3`), so showing them, for example on a "webhook test failed" screen, tells the requester what your internal DNS answers. Answer with a generic "destination not allowed" and log the details (`onBlocked`, or `stage`, `hostname` and `address` of the error).
- Constants: `NET_GUARD_ERROR_CODE`, `NET_GUARD_DEFAULTS` (`lookupTimeoutMs` 10 000, `allowedPorts` `[80, 443]`, `allowedSchemes`, `maxRedirects` 5, `maxResponseBytes` 10 MiB, `fetchTimeoutMs` 30 000), `DNS_RESOLVER`, `BLOCK_STAGE`, the lists above.

## Performance

Measured with `bench/capacity.cjs` (`pnpm build && node bench/capacity.cjs`; no network needed, the resolver is a stub) on 2026-12-13 (UTC) on net-guard 0.11.1: Node.js 24.22.1, Apple M4, one core, with other work on the machine (load average about 4 on 10 cores), three runs of the script, each measurement five rounds per run. The cells are the median of the three run medians, with the range of all fifteen rounds:

| check | built-in policy | with extra subnets and zones |
|---|---|---|
| `isBlockedIp` | 1.04 µs (1.03–1.25), 0.96 M/s | 2.18 µs (2.15–2.88), 0.46 M/s |
| `nonPublicHostReason` | 0.62 µs (0.60–0.69), 1.61 M/s | 1.97 µs (1.91–2.18), 0.51 M/s |
| `nonPublicResolvedReason`, 3 addresses | 3.28 µs (3.18–4.02) | 4.15 µs (3.89–4.96) |
| `createGuardedLookup` on top of the resolver | — | +1.59 µs over the resolver (0.30–2.77; 14.29 vs 12.68) |

The last row is the difference between the guarded lookup and the same stub resolver without the check, taken in each round (the two run interleaved), then the median of the fifteen differences; a single pass on a laptop varies by several microseconds, and the wide range here comes from the load on the machine. The stub answers through `setImmediate`, which is most of the 12.7 µs. The same runs on net-guard 0.10.0 (2026-12-07, a quieter machine) gave 1.01 µs for `isBlockedIp`, 0.55 µs for `nonPublicHostReason` and +1.51 µs (1.00–1.61) for the guarded lookup.

Not measured: the DNS query itself. With the default c-ares resolver every new connection to a name sends A and AAAA queries to the servers in `resolv.conf` (`dns.getServers()`), bypassing nscd if the machine uses it; behind a caching stub (systemd-resolved on `127.0.0.53`, CoreDNS in a cluster) they are answered from that cache as `getaddrinfo` would be. That costs what your DNS server costs (milliseconds unless it answers from its cache), not microseconds.

- An agent pays for the check only on a **new** connection (keep-alive reuses a checked one): microseconds against milliseconds of DNS and TCP.
- Functions called without a prebuilt object compile options on every call: with extra lists a call is 2–4× slower. This is deliberate (a cache keyed by the options object would not see a change to an array after the first call) and matters only on a hot path with hundreds of thousands of checks per second — there, create `createGuardedLookup` or the agents once.

## Guarantees and limits

- **Checked at connection time:** with the agents, the connector, the dispatcher and http2 the client connects only to an address the guard approved, for every new connection (keep-alive reuses an already checked one). The cost is microseconds per new connection (`isBlockedIp` ≈ 1.0 µs, `nonPublicHostReason` ≈ 0.6 µs on a laptop core, more with extra rules) — nothing next to DNS and TCP.
- **The string checks alone do not close DNS rebinding** — `nonPublicResolvedReason` resolves separately from your client. Use them for early validation (rejecting a form field), not as the only protection.
- **Verified against real servers on loopback:** `http.Agent`, undici 7 and 8 (connector, dispatcher, fetch), a real `CONNECT` proxy (exactly one `CONNECT 93.184.216.34:80` per allowed target, none for refused ones), an h2c server (zero TCP connections per refusal), and allow rules through every client against servers on `127.0.0.1` and `::1` on the same port number (a refusal is zero connections at the server an unchecked connection would reach). An SSRF bypass battery (decimal/octal/hex, mapped and compatible IPv6, NAT64, 6to4, Teredo, `localhost.`, percent-encoding and full-width digits, metadata services, rebinding, mixed DNS answers, unavailable DNS) ran in a network-less container through the agent, safe fetch, axios and http2 on Node 24 and 26: no request reached the loopback server.
- **Not verified:** an external corporate proxy; got versions other than 16.2.0, 15.1.0, 14.6.6 and 13.0.0, axios versions other than 1.21.1. Real axios 1.21.1 runs in the unit tests (`src/guarded-axios.spec.ts`, a devDependency) and in [`repro/ssrf-compare`](./repro/README.md) (`createGuardedAxios` blocked all ten URL vectors, and the `HTTP_PROXY` row because it fixes `proxy: false`); real got runs only in the consumer matrix (got is ESM-only and the suite is CommonJS).
- **The default resolver (`resolve4`/`resolve6` through c-ares) does not look in `/etc/hosts`, nsswitch or mDNS and does not append `search` domains:** choose `resolver: 'system'` or your own `resolve` if you rely on them. In Kubernetes that means short service names (`billing`, `billing.prod`) do not resolve with the default resolver, while the FQDN does; on a Docker network a bare service name does (Docker's DNS answers it); measured in [Allow rules](#allow-rules).
- **`resolver: 'system'` serialises net-guard's own lookups:** with the default pool the cap is one `getaddrinfo`, and a slot is freed only by the real answer, so one name whose DNS never answers (an attacker can register one) delays every other guarded lookup of the process until `getaddrinfo` gives up; they fail with `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` after `lookupTimeoutMs` (measured in [Resolver choice](#resolver-choice)). Use it only for names you control, raise `UV_THREADPOOL_SIZE`, or keep c-ares for user-supplied URLs.
- **Allow rules are exact origins pinned to addresses.** No wildcards, no "any name that resolves into this range", no callback; for those, `guarded-fetch` (`allowedHosts`), `request-filtering-agent` (`filter`) and `@atproto-labs/fetch-node` (`checkUrl`) have their own mechanisms. An allow rule on a client that also fetches user URLs lets users reach that origin, redirects included.
- **Custom credential headers:** the safe `fetch` drops `authorization`, `cookie`, `proxy-authorization` and `host` on a redirect to another origin; any other header that carries a secret (an API key) goes along unless you list it in `sensitiveHeaders`. Headers of the request itself are not filtered: if users can set them, drop `Host`, `X-Forwarded-*` and the cloud-metadata headers (`Metadata`, `Metadata-Flavor`, `X-aws-ec2-metadata-token`) yourself.
- **Behind a `CONNECT` proxy the proxy receives the checked IP, not the name:** hostname rules on the proxy do not match, and the application must be able to resolve external names itself.
- **Only the clients you wire it into:** the global `fetch` without a `dispatcher` and `http.globalAgent` are checked only after [`installProcessGuard`](#the-whole-process); Node's built-in proxy support (`NODE_USE_ENV_PROXY`, Node 24.5+) for the global agent, `tls.connect`, a library with its own sockets or a child process are not checked. The guarded agents refuse Node's agent-level proxy setting (`proxyEnv`) at creation; for a proxy use `createGuardedProxyAgents`.
- **Maturity:** the package is new (public since 2026-11-21), has one maintainer and is pre-1.0; the harness, the tests and the [security policy](./SECURITY.md) are how to check it and report what you find.
- **Functions called without a prebuilt object compile options on every call** (2–4× slower with extra rules); on a hot path create the lookup or agents once.
- **Messages:** refusal reasons and error messages are in English. Codes (`code`, `stage`), constants and the `null`/non-`null` contract are stable; do not parse the texts, and do not show them to the requester: they contain the resolved address (see [Audit and metrics](#audit-and-metrics)).

## Failure behavior

Fail closed — "could not determine" means "refused":

- an unparseable address or host, a resolver error, a timeout, an empty DNS answer → refused;
- a DNS answer with **one** non-public address among public ones → refused (also for happy eyeballs);
- an IPv6 address outside `2000::/3` (including unallocated IANA space) → refused;
- an empty `allowedPorts`/`allowedSchemes` list, a malformed subnet or zone, a non-integer limit, `agent.connect` or `socketPath` in client options → an exception at creation, not "no restriction"; `path`, `socketPath` or `socket` in http2 session options → an exception from the connect call;
- a malformed allow rule, one that the client's own `extraBlocked*` settings also forbid, or a raw array as `allow` → an exception at creation; `createAllowRules([])` admits nothing;
- an allowed name whose DNS answer has **one** address outside the rule's addresses → refused (`rule-address`), with no fallback to the built-in policy;
- the safe fetch without a dispatcher, or with one not created by `createGuardedDispatcher` → an exception at creation; a policy list setting that is not a list of strings → an exception naming the setting; an implementation that hides redirects (`opaqueredirect`) → `TypeError`, not an empty response.

## Compatibility

| | Supported and tested |
|---|---|
| Node.js | ≥ 24 (the bypass battery also ran on Node 26) |
| undici | 7.10.0, latest 7, 8.0.0, latest 8 (consumer matrix) |
| TypeScript (consumer) | 6.0 and 7 on the packed tarball (ESM); the package itself builds with 5.9 |
| Clients | `node:http`, `node:https`, `node:http2`, undici, global `fetch` (with a dispatcher from undici 7 on Node 24, 7 or 8 on Node 26); axios 1.21.1, got 16.2.0, 15.1.0, 14.6.6 and 13.0.0 (consumer matrix, types and runtime; 0 probe rows reach a server with each) |

## Testing and development

```sh
pnpm install
pnpm run typecheck       # src and examples/
pnpm run lint            # biome
pnpm test                # jest in groups; no network and no docker needed
pnpm run test:consumers  # the packed tarball with undici 7/8, axios and got 16/15/14/13; needs the npm registry or a warm store
pnpm run build
pnpm run bench:dns       # optional: the DNS starvation measurement, needs docker
```

`pnpm test` runs the suite through `jest-groups` (groups of at most 300 tests, at most 2 workers, one group after another) and fails if any test was skipped. Everything runs on loopback: HTTP, h2c and `CONNECT` servers, a fake DNS server for c-ares, a differential check of the IPv6 parser against `net.isIPv6`/`BlockList` (20 000 seeded cases) and of `isBlockedIp` against a `node:net` `BlockList` built from the same subnet lists (40 000 random addresses plus every subnet boundary; it checks the matcher, not the choice of subnets), and a corpus of host forms (measured with libcurl: `2130706433`, `0x7f.1`, `0177.0.0.1`, `[::ffff:127.0.0.1]` deliver a request to loopback). Every change was checked by mutation, counted by failed tests; details per version are in the [CHANGELOG](./CHANGELOG.md). Benchmarks are in [`bench/`](./bench) (`pnpm build && node bench/capacity.cjs`).

## Security

Report vulnerabilities privately, as described in [SECURITY.md](./SECURITY.md); please do not open a public issue for a bypass.

## License

[MIT](./LICENSE) © 2026 Hoshino Tatsuya
