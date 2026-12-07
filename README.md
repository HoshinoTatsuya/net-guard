# @hoshinotatsuya/net-guard

[![npm](https://img.shields.io/npm/v/@hoshinotatsuya/net-guard.svg)](https://www.npmjs.com/package/@hoshinotatsuya/net-guard)
[![CI](https://github.com/HoshinoTatsuya/net-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/HoshinoTatsuya/net-guard/actions/workflows/ci.yml)

[Russian version](./README.ru.md) · [Changelog](./CHANGELOG.md)

When your Node.js service fetches a URL a user gave it, a check on the URL string still lets `http://[::ffff:127.0.0.1]/`, a name that resolves to `10.0.0.5` or a redirect to `169.254.169.254` reach your internal network; net-guard checks the address at the moment the connection is opened, in every common client.

## Install

```sh
npm install @hoshinotatsuya/net-guard
# only if you use the undici connector, dispatcher or safe fetch with undici's own fetch:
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
| A string check on the URL (`new URL(url).hostname` plus a regex or a list of private ranges) | the text of the host; WHATWG URL already turns `0x7f.1`, `2130706433`, `127.1` and `0177.0.0.1` into `127.0.0.1`, so the regex blocked all four | reached the internal server: `[::ffff:127.0.0.1]` (it becomes `[::ffff:7f00:1]`, which a `127.` pattern does not match), NAT64 `[64:ff9b::7f00:1]`, a name that resolves to `127.0.0.1`, DNS rebinding and a redirect to `169.254.169.254` |
| [`ip`](https://www.npmjs.com/package/ip) `isPublic` / [`private-ip`](https://github.com/frenchbread/private-ip), then the request | an address string: the URL literal or every `dns.lookup` answer | reached the internal server through both: DNS rebinding and a redirect to `169.254.169.254` (string classifiers by design: they see neither the second DNS answer nor the redirect). The `ip` advisory [CVE-2024-29415](https://github.com/advisories/GHSA-2p57-rm9w-gvfp) lists `127.1`, `01200034567` and `::fFFf:127.0.0.1` as wrongly public in 2.0.1 and earlier, with no patched version listed; [CVE-2025-8020](https://github.com/advisories/GHSA-9h3q-32c7-r533): `private-ip` 3.0.2 and earlier does not include multicast `224.0.0.0/4` |
| [`ipaddr.js`](https://github.com/whitequark/ipaddr.js) plus `dns.lookup`, then the request (check, then fetch) | the literal in every `inet_aton` form (all four blocked, `10.0.0.5` too) and the DNS answer you looked up | reached the internal server: DNS rebinding (the client resolves the name again when it connects) and a redirect to `169.254.169.254` (every redirect needs the same check by hand). ipaddr.js is a good parser: the gap is in when the check runs, not in the parsing |
| A `lookup` hook in `http.Agent` (`new Agent({ lookup })`), even with net-guard's `isBlockedIp` inside | every name, at connection time (a name resolving to `127.0.0.1` and DNS rebinding were blocked) | reached the internal server on every address literal: the four IPv4 forms, `[::ffff:127.0.0.1]`, NAT64, `10.0.0.5` and the redirect to `169.254.169.254`; with `HTTP_PROXY` set, the only connection the agent opened was the one to the proxy, and the proxy made the request to the target. Node connects a literal without calling `lookup`; the same "control" case is in [`src/guarded-agent.spec.ts`](./src/guarded-agent.spec.ts) |
| [`request-filtering-agent`](https://github.com/azu/request-filtering-agent) | the connected address after DNS, literals included, for each new connection of an `http(s).Agent`; IPv6 only inside `2000::/3` | blocked all eight vectors of the first table. Its README: Node's built-in `fetch` is not supported, because it does not take an `http.Agent` ([issue #23](https://github.com/azu/request-filtering-agent/issues/23)). It does better than net-guard where you need to let specific private addresses through: `allowPrivateIPAddress: true` plus a `filter` callback; net-guard's own rules can only narrow |
| [`ssrf-req-filter`](https://github.com/y-mehta/ssrf-req-filter) | the literal host and the resolved address (the socket `'lookup'` event) in `http(s)` agents for axios and node-fetch | blocked all eight vectors of the first table. Its GitHub README (not yet in the 1.1.1 README on npm) lists a known limitation: no check when a custom `lookup` is set (for example `cacheable-lookup` or axios `config.lookup`); undici and `fetch` are not mentioned |
| net-guard | the address at connection time in `http(s)` agents, the undici connector and dispatcher, a safe `fetch` that re-checks every redirect, `http2.connect` and `CONNECT` proxies | blocked all eleven vectors, `HTTP_PROXY` included: `guardedAxiosConfig` sets `proxy: false`, so axios connects to the target and the agent checks it; that fits applications that do not need a proxy, and for those that do, the [`CONNECT` proxy agents](#lookup-http2-and-proxies) check the target before the proxy is asked to connect. Left open: cannot open a range for a trusted internal host; the c-ares resolver (default) does not read `/etc/hosts`; got is covered by a config object and is not tested against the real library; see [Guarantees and limits](#guarantees-and-limits) |

Measured on 2026-12-07 on Node.js 24.11.0 with axios 1.21.1 as the client, by [`repro/ssrf-compare`](./repro/ssrf-compare) in a container without network (every address, the DNS server and the egress proxy are on its loopback interface). Each package is used the way its README shows; `ip`, `private-ip` and `ipaddr.js` check the URL literal or every `dns.lookup` answer before a plain axios request. Without a guard, every vector reached the internal server.

| Vector | string check | `lookup` hook | `ip` 2.0.1 | `private-ip` 3.0.2 | `ipaddr.js` 2.5.0 | `ssrf-req-filter` 1.1.1 | `request-filtering-agent` 3.3.1 | **net-guard** |
|---|---|---|---|---|---|---|---|---|
| `0x7f.1`, `2130706433`, `127.1`, `0177.0.0.1` | blocked | **reached** | blocked | blocked | blocked | blocked | blocked | blocked |
| a name that resolves to `127.0.0.1` | **reached** | blocked | blocked | blocked | blocked | blocked | blocked | blocked |
| DNS rebinding (public for the check, `127.0.0.1` for the connection) | **reached** | blocked | **reached** | **reached** | **reached** | blocked | blocked | blocked |
| redirect from a public page to `169.254.169.254` | **reached** | **reached** | **reached** | **reached** | **reached** | blocked | blocked | blocked |
| address literal `10.0.0.5` (no `lookup` call) | blocked | **reached** | blocked | blocked | blocked | blocked | blocked | blocked |

The third-party columns cover the eight address-form, name, rebinding and redirect vectors above; the mapped-IPv6, NAT64 and proxy vectors are compared for net-guard and the hand-written approaches only:

| Vector | string check | `lookup` hook | **net-guard** |
|---|---|---|---|
| `[::ffff:127.0.0.1]` | **reached** | **reached** | blocked |
| NAT64 `[64:ff9b::7f00:1]` | **reached** | **reached** | blocked |
| axios reads `HTTP_PROXY` (target `169.254.169.254`) | blocked | **reached** | blocked |

The proxy row is about where the check belongs. axios reads `HTTP_PROXY` by itself; with a proxy, the connection the application makes is the one to the proxy, and the request to the target is made by the proxy. Restricting destinations behind a proxy is the proxy's job (its egress rules), or the application checks the target before it hands the request to the proxy. The string check blocked this vector only because it reads the target from the URL, and the target here is a literal. net-guard's `guardedAxiosConfig` sets `proxy: false`, so the check stays on the target; that only fits applications that do not need a proxy. If yours does, use [`createGuardedProxyAgents`](#lookup-http2-and-proxies): the target is checked first, and the proxy receives `CONNECT` to the checked address.

## Reproduce it yourself

`sh repro/run.sh` builds this checkout, installs the compared packages at the exact versions above (inside `repro/` only, no install scripts) and runs the comparison in a container without network; it exits non-zero if net-guard lets any vector through. What each script shows and the full output: [repro/README.md](./repro/README.md).

## What it does

- Decides whether a host, URL or address is public: every IPv4 form `inet_aton` accepts, IPv4-mapped and NAT64 IPv6, IPv6 zones, internal name zones, cloud metadata endpoints. [What counts as non-public](#what-counts-as-non-public)
- Enforces the decision when the connection is opened: `http`/`https` agents and a guarded `lookup` for `node:http(s)`, axios and got. [Agents](#agents-for-nodehttps-axios-and-got)
- An undici connector and dispatcher, and a safe `fetch` that re-checks every redirect and caps redirects, body size and total time. [undici and fetch](#undici-and-fetch)
- `http2.connect` and HTTP `CONNECT` proxies that receive the already-checked address, so the proxy never resolves the name. [`lookup`, http2 and proxies](#lookup-http2-and-proxies)
- DNS that does not starve the process: c-ares by default, or the system resolver behind a process-wide cap. [Resolver choice](#resolver-choice)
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

## Background

**SSRF protection for Node.js.** When your service fetches a URL that a user, a webhook configuration or a crawled page gave it, the destination must be a *public* address — not your Redis, not an admin panel on the internal network, not the outgoing proxy and not the cloud metadata service at `169.254.169.254`.

A hand-written check usually fails in one of these ways: it parses only canonical addresses (`0x7f.1`, `2130706433`, `0177.0.0.1`, `[::ffff:127.0.0.1]` all reach loopback through libcurl and Node), it checks the name but the client connects to a different DNS answer (DNS rebinding), it checks the first URL but not the redirect to `http://169.254.169.254/`, or it protects the `lookup` while address literals connect without one. This package decides publicity in one place and enforces it **at connection time** in every common client:

- **checks** — `nonPublicHostReason`, `nonPublicUrlReason`, `nonPublicResolvedReason`, `isBlockedIp`;
- **enforcement** — guarded `http`/`https` agents, a guarded `lookup`, an undici connector and dispatcher, a safe `fetch` (every redirect re-checked, body/time/redirect caps), ready configs for axios and got, `http2.connect`, and HTTP `CONNECT` proxies that receive the already-checked address;
- **DNS that does not starve the process** — c-ares by default (sockets in the event loop; a timeout really cancels the query), or the system resolver behind a process-wide concurrency cap;
- **audit** — an `onBlocked` hook and per-stage counters.

When in doubt it refuses: an unparseable address, a resolver failure, an empty DNS answer, an address outside the IPv6 global unicast space.

The package is stricter than a hand-written check on `node:net` `BlockList` that rejects only `localhost` by name form: names without a dot, internal zones and forms such as `0x7f.1` / `2130706433` are refused by form, not only after DNS. When you switch from such a check, run your end-to-end tests before rollout.

## Requirements

| Requirement | |
|---|---|
| Node.js | ≥ 24 |
| `undici` | `^7.10.0 \|\| ^8.0.0`, optional peer. The package never imports it: you pass the module in, so there is no runtime dependency at all |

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

Clients: `node:http(s)` — `createGuardedAgents`; undici and `fetch` — `createGuardedDispatcher` / `createGuardedConnect` / `createSafeFetch`; axios — `guardedAxiosConfig`; got — `guardedGotOptions`; `node:http2` — `createGuardedHttp2Connect`; behind an HTTP proxy — `createGuardedProxyAgents` or `proxy` on the undici connector.

## What counts as non-public

| | Refused |
|---|---|
| IPv4 | `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.88.99/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4`, and Azure WireServer `168.63.129.16/32` (`BLOCKED_IPV4_SUBNETS`) |
| IPv6 | everything outside global unicast `2000::/3`, plus `::/96`, `::ffff:0:0:0/96`, `64:ff9b:1::/48`, `100::/64`, `2001::/23`, `2001:db8::/32`, `2002::/16`, `3fff::/20`, `5f00::/16`, `fc00::/7`, `fe80::/10`, `fec0::/10`, `ff00::/8` (`BLOCKED_IPV6_SUBNETS`). IPv4-mapped (`::ffff:a.b.c.d`) and NAT64 (`64:ff9b::/96`, plus your `extraNat64Prefixes`) are judged by the embedded IPv4. A zone (`fe80::1%eth0`) is parsed; `isBlockedIp` always refuses an address with a zone |
| address forms | every form libcurl/`inet_aton` accept: hex (`0x7f.1`), a single number (`2130706433`), short (`127.1`), trailing dot; an octet with a leading zero (`012.0.0.1`, octal for libcurl) is unparseable and therefore refused |
| names | names without a dot, `localhost`, `*.localhost`, `*.local`, `*.internal`, `*.localdomain`, `*.home.arpa`, `*.lan`, `*.corp`, `*.home`, `metadata.tencentyun.com` (`BLOCKED_NAME_SUFFIXES`) — refused before DNS; any other name is refused if **any** of its DNS answers is non-public |
| ports and schemes | by default only ports 80 and 443 and schemes `http:`/`https:` (agents, connector, http2, proxy, safe fetch, URL checks) |
| unix sockets | a `socketPath` in client options is refused |

`CLOUD_METADATA_ENDPOINTS` lists the metadata services of AWS, GCP, Azure, Yandex Cloud, Alibaba, Oracle, DigitalOcean, Tencent and OpenStack (names, IPv4, IPv6); a test checks that the built-in policy closes every entry. For that, Azure WireServer `168.63.129.16/32` (a public range) and the name `metadata.tencentyun.com` (a public zone, link-local inside the cloud) are in the built-in lists. All exported lists are frozen.

**Your own rules** only narrow, never open: `extraBlockedSubnets` (CIDR, IPv4 and IPv6 mixed), `extraBlockedNameSuffixes` (zones; Unicode → punycode, `.Corp.Example.` → `corp.example`), `extraNat64Prefixes` (exactly `/96`). An IPv4 subnet also applies to the embedded IPv4 (`::ffff:a.b.c.d`, NAT64); an IPv6 subnet also applies to those prefixes themselves (`::ffff:0:0/96` closes every mapped address). A typo (no prefix length, prefix longer than the address, `*.corp`, an empty zone, garbage after the prefix) throws instead of silently dropping the rule. These options are accepted by every function and factory below.

## Usage and API

### Checks

| Function | Returns | Notes |
|---|---|---|
| `nonPublicHostReason(host, options?)` | reason `string` or `null` | form of the host only, no DNS: literals, names, zones. `allowPort: true` strips a port (`example.com:8080`, `[::1]:443`); `false` refuses a port in any form; unset — a port on a name or IPv4 is refused, `[IPv6]:port` is stripped |
| `nonPublicUrlReason(url, options?)` | reason or `null` | scheme (`allowedSchemes`), port (`allowedPorts`, `'any'` to skip), host form. An unparseable URL is a reason, not an exception |
| `nonPublicResolvedReason(host, lookup?, options?)` | `Promise<reason \| null>` | the host form, then **every** address from DNS. Resolver failure, timeout (`lookupTimeoutMs`, default 10 s) and an empty answer are reasons. Does not close DNS rebinding by itself — use an agent or connector for the connection |
| `isBlockedIp(address, policy?)` | `boolean` | for an address you already have: `socket.remoteAddress`, libcurl's `PRIMARY_IP`. Unparseable → `true` |

The reasons are human-readable texts (in English, e.g. `address 127.0.0.1 is not public`); for decisions compare with `null`.

Host details: a bare IPv6 address never carries a port (`::1:443` is an address). A port outside 1–65535, an empty port (`[::1]:`) and garbage after the bracket are refused. A zone on a global IPv6 address is a non-standard form and is refused with its own reason.

### Agents for `node:http(s)`, axios and got

`createGuardedHttpAgent(options?)`, `createGuardedHttpsAgent(options?)`, `createGuardedAgents(options?)` → `{ http, https }`. Options are the usual `http.Agent`/`https.Agent` options plus the guard options: policy, `allowedPorts` (default `[80, 443]`, or `'any'`), `resolver` (`'c-ares'` default or `'system'`), `resolve` (your own resolver), `lookupTimeoutMs`, `onBlocked`. Address literals are checked in `createConnection` (Node connects literals without `lookup`), names through the guarded `lookup`; a `lookup` in request options cannot replace it. A refusal is an `'error'` on the request with `BlockedDestinationError`; no socket is created. Use the **pair**: clients pick the agent by the target's protocol, and a redirect to `http://` would otherwise leave through the global agent.

Why an agent and not only `new http.Agent({ lookup: guardedLookup })`: for `http://169.254.169.254/` and `http://127.0.0.1/` `net` connects without calling `lookup`, and the request goes out (checked against a server on 127.0.0.1: status 200 and one connection). For undici the same holds: `connect.lookup: guardedLookup` alone lets a literal and a redirect to a literal through — use `createGuardedConnect(buildConnector)`.

```ts
// axios.create(axiosConfig): guarded agents, proxy: false, redirect, size and time limits.
export const axiosConfig = guardedAxiosConfig({ ...policy, timeoutMs: 10_000 });

// got.extend(gotOptions): guarded agents, http2: false (got's http2 bypasses agents).
export const gotOptions = guardedGotOptions(policy);
```

- `guardedAxiosConfig(options?)` → `{ httpAgent, httpsAgent, proxy: false, maxRedirects, maxContentLength, maxBodyLength, timeout }` (`proxy: false` matters: axios reads `HTTP_PROXY` itself, and with a proxy the connection the agent checks is the one to the proxy, while the request to the target is made by the proxy). `proxy: false` only fits applications that do not need a proxy; if yours does, use `createGuardedProxyAgents` (see [`lookup`, http2 and proxies](#lookup-http2-and-proxies)), which checks the target before handing the request to the proxy.
- `guardedGotOptions(options?)` → `{ agent: { http, https }, http2: false, maxRedirects, timeout: { request } }`; got has no body size cap.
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
- `createSafeFetch({ dispatcher, fetch?, maxRedirects, maxResponseBytes, timeoutMs, allowedPorts, allowedSchemes, sensitiveHeaders, onBlocked, ...policy })` → `(input, init?) => Promise<Response>`. `dispatcher` is **required** and must be a guarded one: the URL check sees only the host form, while names resolving to internal addresses and DNS rebinding are closed by the connector. Every redirect is checked before it is followed; `authorization`, `cookie`, `proxy-authorization`, `host` and your `sensitiveHeaders` do not go to another origin; 303, and POST on 301/302, become GET without a body; the body is capped by `content-length` and while reading (the source is cancelled); the total time includes redirects and reading the body; responses without a body (204, 205, 304, HEAD) are handled before the size check. Errors: `BlockedDestinationError`, `ERR_NET_GUARD_TOO_MANY_REDIRECTS`, `ERR_NET_GUARD_RESPONSE_TOO_LARGE`, `ERR_NET_GUARD_FETCH_TIMEOUT`.

### `lookup`, http2 and proxies

- `guardedLookup` / `createGuardedLookup(options?)` — the `dns.lookup` shape (callback, `all`, `family`, `hints`, `order`): resolves the name to **all** addresses and fails with `BlockedDestinationError` if any is non-public, so the client connects exactly to the checked answer. Alone it does not protect against address literals — prefer the agents and the connector.
- `createGuardedHttp2Connect(options?)` → an `http2.connect` replacement (`node:http2` bypasses `http(s)` agents). A forbidden host form, literal or port throws from the call; a name resolving to an internal address emits `'error'` on the session.
- `createGuardedProxyAgents({ proxy, proxyConnectTimeoutMs = 10 000, ...agentOptions })` → `{ http, https }` for `node:http(s)`, axios, got; for undici pass `proxy` to the connector or dispatcher. With a proxy, the connection the application makes is the one to the **proxy**, and the request to the target is made by the proxy: restricting destinations there is the proxy's job (its egress rules), or the application checks the target before it hands the request to the proxy. These agents do the latter: the target is checked as usual and the proxy receives `CONNECT <checked address literal>:<port>` — it never resolves the name, so DNS rebinding between check and connection is closed; TLS to the target runs inside the tunnel with SNI. Proxy credentials go in the URL (`http://user:pass@proxy:3128`). Plain HTTP also goes through a tunnel (`CONNECT address:80`); a proxy that allows `CONNECT` only to 443 refuses it, and that is `ERR_NET_GUARD_PROXY_TUNNEL_FAILED`, not a bypass.

```ts
// node:http2 bypasses http(s) agents: use the guarded connect.
const connect = createGuardedHttp2Connect({ ...policy, allowedPorts: [443, 8443] });
export const openSession = (authority: string) => connect(authority);

// Behind an HTTP proxy: the target is checked, the proxy gets CONNECT to the checked address literal.
export const proxied = createGuardedProxyAgents({ proxy: 'http://proxy.example:3128', ...policy });
```

### Ports and schemes

`allowedPorts` (default `[80, 443]`, `'any'` to skip the check) applies to the agents, the undici connector, http2, the proxy, the safe fetch and `nonPublicUrlReason`; `allowedSchemes` (default `http:`/`https:`) applies to the URL checks. SSRF to an internal port of a public address (Redis on :6379, a panel on :8080) is the same class as an internal address. An empty list is an exception, not "no restriction".

### Resolver choice

| `resolver` | How | When |
|---|---|---|
| `'c-ares'` (default) | `dns.Resolver`: queries are sockets in the event loop, no libuv thread is used, a timeout cancels the query. Servers — `dns.getServers()` (your `dns.setServers()` applies) | default |
| `'system'` | `getaddrinfo` in the libuv pool, behind a process-wide cap one below the pool's slow-work quota (`UV_THREADPOOL_SIZE` 4 → 1, 8 → 3), so at least one thread is always left to the rest of the process. Excess lookups wait in the package's queue (not in the pool) until `lookupTimeoutMs`; more than 1024 waiting → `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` | names from `/etc/hosts`, nsswitch, mDNS or resolv.conf `search` domains — **c-ares reads none of them** |
| `resolve` option | your function | your own DNS, tests without network |

Why it matters: a timeout around `dns.lookup` releases the *caller* but not the thread — `getaddrinfo` keeps running for seconds, and libuv gives it at most half the pool. The same queue serves name resolution for the whole process: the database driver, Redis, the cloud client. File I/O and `crypto` are not affected (they have their own quota).

Measured on 2026-12-07 at 09:01 UTC on net-guard 0.9.0 (this checkout after `pnpm build`) with `NET_GUARD_BENCH_IMAGE=node:24.11.0-alpine sh scripts/bench-dns-docker.sh`: Node.js 24.11.0 on Alpine Linux (musl), a container without network, Docker Desktop 29.9.3 on macOS 27.0.1, Apple M4. The script's default image, `node:24-bookworm-slim` (glibc), was not available locally and was not pulled for this run, so these are musl numbers. DNS is a server on 127.0.0.1 that never answers, `lookupTimeoutMs: 1000`, default `UV_THREADPOOL_SIZE` (4, so the `'system'` cap is 1); each point is a fresh process. After net-guard has returned its refusals, the script times an unrelated `dns.lookup('localhost')` in the same process:

| hung lookups through net-guard | `localhost`, c-ares (default) | `localhost`, `resolver: 'system'` |
|---|---|---|
| 0 | 11 ms | 12 ms |
| 1 | 10 ms | 7 ms |
| 2 | 10 ms | 6 ms |
| 4 | 10 ms | 7 ms |

Every hung lookup got `ETIMEOUT` after 1005–1008 ms with both resolvers; none was refused with `BUSY`. With `resolver: 'system'`, `netGuardStats().systemLookups` at the probe showed `inFlight: 1, waiting: 0` at 1, 2 and 4 hung lookups: one `getaddrinfo` still held one pool thread after its caller had left, and the cap kept the others out of the pool. An earlier run the same day (same command, image and machine) gave 11/10/10/12 ms for c-ares and 12/6/6/6 ms for `'system'`, so differences of a few milliseconds between points are run-to-run noise.

There is no "before" column: every release on npm (0.7.2 onwards) already resolves this way, and the earlier versions that an older table here compared against were never published, so their numbers could not be reproduced and were removed. Reproduce with `pnpm build && NET_GUARD_BENCH_IMAGE=node:24.11.0-alpine sh scripts/bench-dns-docker.sh` (needs docker; without the variable the script uses `node:24-bookworm-slim`). Exit code 1 means the unrelated lookup waited longer than 500 ms at least at one point; an optional argument, the `dist` directory of another build, adds its rows labelled `before`. Since 0.7.0 `resolver: 'system'` makes excess lookups wait in the package's queue instead of refusing them at once.

- c-ares: one resolver per lookup (a c-ares cancel drops all queries of the resolver); finished ones are reused.
- `resolver: 'system'`: a slot is released on the **real** `getaddrinfo` answer, not on the timeout. The cap's counter is shared by all copies of the package in one process (a key in `globalThis`).
- `nonPublicResolvedReason` uses c-ares by default too (`resolver` in options); a `lookup` you pass as the second argument cannot be cancelled — the timeout only releases it.
- `netGuardStats().systemLookups` → `{ inFlight, limit, waiting, refused }`: how many `getaddrinfo` calls are in the pool now (including those whose caller already left), how many wait for a slot, how many were refused.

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

- `onBlocked(event)` — on every refusal by lookup, agents, connector, http2, proxy and safe fetch: `{ stage, target, reason, address }`. An exception from the hook does not cancel the refusal; it becomes a process warning.
- `netGuardStats()` → `{ blocked: { [stage]: count }, systemLookups: { inFlight, limit, waiting, refused } }`.
- `BlockedDestinationError` — `code` `ERR_NET_GUARD_BLOCKED_DESTINATION`, `hostname`, `reason`, `address` (the non-public DNS answer, if any), `stage` (`BLOCK_STAGE`: `host`, `address`, `empty-answer`, `port`, `scheme`, `socket-path`). Compatible with `NodeJS.ErrnoException`, so sockets and HTTP clients pass it to `'error'` as is.
- Constants: `NET_GUARD_ERROR_CODE`, `NET_GUARD_DEFAULTS` (`lookupTimeoutMs` 10 000, `allowedPorts` `[80, 443]`, `allowedSchemes`, `maxRedirects` 5, `maxResponseBytes` 10 MiB, `fetchTimeoutMs` 30 000), `DNS_RESOLVER`, `BLOCK_STAGE`, the lists above.

## Performance

Measured with `bench/capacity.cjs` (`pnpm build && node bench/capacity.cjs`; no network needed, the resolver is a stub), Node 24 on a laptop, one core:

| check | built-in policy | with extra subnets and zones |
|---|---|---|
| `isBlockedIp` | 0.9 M/s (1.1 µs) | 0.42 M/s (2.4 µs) |
| `nonPublicHostReason` | 1.7 M/s (0.6 µs) | 0.45 M/s (2.2 µs) |
| `nonPublicResolvedReason`, 3 addresses | 3.1 µs | 3.8 µs |
| `createGuardedLookup` on top of the resolver | — | +1.5 µs over the resolver (14.1 vs 12.6) |

- An agent pays for the check only on a **new** connection (keep-alive reuses a checked one): microseconds against milliseconds of DNS and TCP.
- Functions called without a prebuilt object compile options on every call: with extra lists a call is 2–4× slower. This is deliberate (a cache keyed by the options object would not see a change to an array after the first call) and matters only on a hot path with hundreds of thousands of checks per second — there, create `createGuardedLookup` or the agents once.

## Guarantees and limits

- **Checked at connection time:** with the agents, the connector, the dispatcher and http2 the client connects only to an address the guard approved, for every new connection (keep-alive reuses an already checked one). The cost is microseconds per new connection (`isBlockedIp` ≈ 1.1 µs, `nonPublicHostReason` ≈ 0.6 µs on a laptop core, more with extra rules) — nothing next to DNS and TCP.
- **The string checks alone do not close DNS rebinding** — `nonPublicResolvedReason` resolves separately from your client. Use them for early validation (rejecting a form field), not as the only protection.
- **Verified against real servers on loopback:** `http.Agent`, undici 7 and 8 (connector, dispatcher, fetch), a real `CONNECT` proxy (exactly one `CONNECT 93.184.216.34:80` per allowed target, none for refused ones), an h2c server (zero TCP connections per refusal). An SSRF bypass battery (decimal/octal/hex, mapped and compatible IPv6, NAT64, 6to4, Teredo, `localhost.`, percent-encoding and full-width digits, metadata services, rebinding, mixed DNS answers, unavailable DNS) ran in a network-less container through the agent, safe fetch, axios and http2 on Node 24 and 26: no request reached the loopback server.
- **Not verified:** real got (only the shape of the config and that the agents are guarded — it is not a dependency of the package), an external corporate proxy. Real axios (1.21.1) is exercised only by [`repro/ssrf-compare`](./repro/README.md), not by the unit tests: `guardedAxiosConfig` blocked all eleven vectors there.
- **c-ares does not read `/etc/hosts`, nsswitch, mDNS or `search` domains:** choose `resolver: 'system'` or your own `resolve` if you rely on them.
- **No allow rules:** your own rules only narrow the built-in policy; a trusted internal host cannot be let through.
- **Functions called without a prebuilt object compile options on every call** (2–4× slower with extra rules); on a hot path create the lookup or agents once.
- **Messages:** refusal reasons and error messages are in English. Codes (`code`, `stage`), constants and the `null`/non-`null` contract are stable; do not parse the texts.

## Failure behavior

Fail closed — "could not determine" means "refused":

- an unparseable address or host, a resolver error, a timeout, an empty DNS answer → refused;
- a DNS answer with **one** non-public address among public ones → refused (also for happy eyeballs);
- an IPv6 address outside `2000::/3` (including unallocated IANA space) → refused;
- an empty `allowedPorts`/`allowedSchemes` list, a malformed subnet or zone, a non-integer limit, `agent.connect` or `socketPath` in client options → an exception at creation, not "no restriction";
- the safe fetch without a dispatcher → an exception at creation; an implementation that hides redirects (`opaqueredirect`) → `TypeError`, not an empty response.

## Compatibility

| | Supported and tested |
|---|---|
| Node.js | ≥ 24 (the bypass battery also ran on Node 26) |
| undici | 7.10.0, latest 7, 8.0.0, latest 8 (consumer matrix) |
| TypeScript (consumer) | 6.0 and 7 on the packed tarball (ESM); the package itself builds with 5.9 |
| Clients | `node:http`, `node:https`, `node:http2`, undici, global `fetch`; axios and got via config objects |

## Testing and development

```sh
pnpm install
pnpm run typecheck       # src and examples/
pnpm run lint            # biome
pnpm test                # jest in groups; no network and no docker needed
pnpm run test:consumers  # the packed tarball with undici 7/8; needs network access to the npm registry
pnpm run build
pnpm run bench:dns       # optional: the DNS starvation measurement, needs docker
```

`pnpm test` runs the suite through `jest-groups` (groups of at most 300 tests, at most 2 workers, one group after another) and fails if any test was skipped. Everything runs on loopback: HTTP, h2c and `CONNECT` servers, a fake DNS server for c-ares, a differential check of the IPv6 parser against `net.isIPv6`/`BlockList` (20 000 seeded cases) and of `isBlockedIp` against `node:net` `BlockList` (40 000 random addresses plus every subnet boundary), and a corpus of host forms (measured with libcurl: `2130706433`, `0x7f.1`, `0177.0.0.1`, `[::ffff:127.0.0.1]` deliver a request to loopback). Every change was checked by mutation, counted by failed tests; details per version are in the [CHANGELOG](./CHANGELOG.md). Benchmarks are in [`bench/`](./bench) (`pnpm build && node bench/capacity.cjs`).

## License

[MIT](./LICENSE) © 2026 Hoshino Tatsuya
