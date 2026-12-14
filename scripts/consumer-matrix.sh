#!/usr/bin/env bash
# undici consumer matrix: the built package (npm pack) is installed into throwaway
# ESM projects with different undici majors. In each:
#   - tsc: the consumer's undici module is accepted by `createGuardedDispatcher`,
#     its `buildConnector` by `createGuardedConnect`, its `fetch` by `createSafeFetch`
#     (a plain Agent is refused by `createSafeFetch`, compose() of the guarded one is accepted and still guarded)
#     (real undici types, no casts);
#   - runtime against a loopback server: the unguarded control gets 200;
#     installProcessGuard puts the built-in fetch, undici.fetch and http/https without an agent behind
#     the guard (each refuses 127.0.0.1) and restore() takes it back (run it on Node 24 AND Node 26);
#     the guarded dispatcher, connector and safe fetch (with undici's fetch, and with Node's
#     global fetch where it takes the consumer's dispatcher: same or older undici major than the
#     one bundled with Node) reject the literal
#     127.0.0.1 and the name localhost with the guard code; an allowed name reaches
#     the server, a name resolving to an internal address does not. Allow rules with the consumer's
#     own buildConnector: the rule origin reaches the server (directly and through the safe fetch),
#     another name of the same address and the allowed name re-pointed elsewhere do not. The number
#     of requests at the server is exactly the number of allowed ones.
#
# Allowed path without going to the network: the consumer's `buildConnector` is wrapped:
# the guarded lookup is asked first (the guard's verdict), and only an APPROVED
# answer is replaced with the loopback server address. A guard rejection passes through as is.
#
# Tested undici majors: `UNDICI_VERSIONS` below; peerDependencies.undici
# must cover each of them (checked by src/undici-peer.spec.ts).
#
# Client cases (axios, got): the same tarball in a project with real axios and got. tsc: createGuardedAxios
# and createGuardedGot take the real modules and return their own instance types (AxiosInstance, Got); a
# typo in the got defaults is a type error. Runtime: scripts/client-options-probe.mjs tries every
# per-request option that could open a connection around the guarded agents against loopback servers
# (zero may reach them) and checks that allowed requests are still answered. `CLIENT_CASES` below.
#
# Run: scripts/consumer-matrix.sh [undici|clients] (both by default). Directories come from mkdtemp and
# are removed at the end.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/net-guard-consumers-XXXXXX")"
cleanup() {
  case "${WORK}" in
    "${TMPDIR:-/tmp}"/net-guard-consumers-*) rm -rf "${WORK}" ;;
  esac
}
trap cleanup EXIT

UNDICI_VERSIONS=(7.10.0 7.30.2 8.0.0 8.12.4)
# "<axios> <got> <typescript>": got 16 (ESM, its own http2 pool), 15 and 14, and got 13 (http2-wrapper).
CLIENT_CASES=("1.21.1 16.2.0 6.0.3" "1.21.1 15.1.0 6.0.3" "1.21.1 14.6.6 6.0.3" "1.21.1 13.0.0 6.0.3")
ONLY="${1:-all}"

(cd "${ROOT}" && pnpm build >/dev/null && npm pack --silent --pack-destination "${WORK}" >/dev/null)
TARBALL="$(ls "${WORK}"/hoshinotatsuya-net-guard-*.tgz)"

CONSUMER_TS="import * as undici from 'undici';
import { createAllowRules, createGuardedConnect, createGuardedDispatcher, createSafeFetch, installProcessGuard } from '@hoshinotatsuya/net-guard';

// skipLibCheck hides errors in the package declarations, and an unresolvable import in them
// silently becomes any. The assertion below does not compile if an export became any.
type IsAny<T> = 0 extends 1 & T ? true : false;
type NotAny<T> = IsAny<T> extends true ? never : true;
export const typed: [
  NotAny<typeof createGuardedDispatcher>, NotAny<typeof createGuardedConnect>, NotAny<typeof createSafeFetch>,
  NotAny<typeof createAllowRules>, NotAny<typeof installProcessGuard>,
] = [true, true, true, true, true];

export const dispatcher = createGuardedDispatcher(undici, { agent: { keepAliveTimeout: 10_000 } });
export const agent = new undici.Agent({ connect: createGuardedConnect(undici.buildConnector) });
export const safeFetch = createSafeFetch({ dispatcher, fetch: undici.fetch });
// The real undici module is what installProcessGuard takes (not called here: tsc only).
export const installGuard = () => installProcessGuard(undici, { allowedPorts: 'any' });
// Without fetch: the global fetch, still with a dispatcher from the undici package.
export const globalSafeFetch = createSafeFetch({ dispatcher });
// Allow rules: the same object for the dispatcher and, through it, the safe fetch.
export const allow = createAllowRules([{ origin: 'https://models.internal:8443', addresses: ['10.20.0.0/24'], label: 'models' }]);
export const allowSafeFetch = createSafeFetch({ dispatcher: createGuardedDispatcher(undici, { allow }), fetch: undici.fetch });
"

RUNTIME_MJS="import * as undici from 'undici';
import http, { createServer } from 'node:http';
import https from 'node:https';
import { createAllowRules, createGuardedConnect, createGuardedDispatcher, createSafeFetch, installProcessGuard } from '@hoshinotatsuya/net-guard';

// Run ceiling: a hung request must become a failure, not hold the matrix.
setTimeout(() => { console.error('60 s ceiling: the run hung'); process.exit(2); }, 60_000).unref();
const GUARD_CODE = 'ERR_NET_GUARD_BLOCKED_DESTINATION';
let requests = 0;
const server = createServer((_req, res) => { requests += 1; res.end('ok'); });
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const { port } = server.address();

// Names without network: the public one -> a documented public address, the second -> internal.
const table = { 'public.example': '93.184.215.14', 'evil.example': '10.1.2.3' };
const resolve = (host, _options, callback) => {
  const address = table[host];
  if (address === undefined) { callback(Object.assign(new Error('ENOTFOUND ' + host), { code: 'ENOTFOUND' }), []); return; }
  callback(null, [{ address, family: 4 }]);
};
// The verdict belongs to the guarded lookup; an approved answer is routed to the fixture server.
const loopbackConnector = (options) => undici.buildConnector({
  ...options,
  lookup: (host, lookupOptions, callback) => options.lookup(host, lookupOptions, (error, address, family) => {
    if (error) { callback(error); return; }
    if (lookupOptions && lookupOptions.all) { callback(null, [{ address: '127.0.0.1', family: 4 }]); return; }
    callback(null, '127.0.0.1', 4);
  }),
});

const results = {};
const failures = [];
const guardCode = (error) => {
  for (let e = error; e; e = e.cause) { if (e.code === GUARD_CODE) return GUARD_CODE; }
  return 'other error: ' + String(error && (error.cause?.code ?? error.message));
};
const expectStatus = async (name, run) => {
  try { const response = await run(); await response.text(); results[name] = response.status; }
  catch (error) { results[name] = 'BLOCKED ' + guardCode(error); }
  if (results[name] !== 200) failures.push(name);
};
const expectBlocked = async (name, run) => {
  try { const response = await run(); results[name] = 'PASSED ' + response.status; }
  catch (error) { results[name] = guardCode(error); }
  if (results[name] !== GUARD_CODE) failures.push(name);
};
const url = (host) => 'http://' + host + ':' + port + '/';

const control = new undici.Agent();
await expectStatus('control without guard', () => undici.fetch(url('127.0.0.1'), { dispatcher: control }));

const dispatcher = createGuardedDispatcher(undici, { allowedPorts: 'any' });
await expectBlocked('dispatcher: literal 127.0.0.1', () => undici.fetch(url('127.0.0.1'), { dispatcher }));
await expectBlocked('dispatcher: name localhost', () => undici.fetch(url('localhost'), { dispatcher }));

const routed = createGuardedDispatcher({ Agent: undici.Agent, buildConnector: loopbackConnector }, { allowedPorts: 'any', resolve });
await expectStatus('dispatcher: allowed name', () => undici.fetch(url('public.example'), { dispatcher: routed }));
await expectBlocked('dispatcher: name resolving to an internal address', () => undici.fetch(url('evil.example'), { dispatcher: routed }));

const connected = new undici.Agent({ connect: createGuardedConnect(loopbackConnector, { allowedPorts: 'any', resolve }) });
await expectStatus('connect: allowed name', () => undici.fetch(url('public.example'), { dispatcher: connected }));
await expectBlocked('connect: literal 127.0.0.1', () => undici.fetch(url('127.0.0.1'), { dispatcher: connected }));

const safeFetch = createSafeFetch({ dispatcher: routed, fetch: undici.fetch, allowedPorts: 'any' });
await expectStatus('safeFetch: allowed name', () => safeFetch(url('public.example')));
await expectBlocked('safeFetch: literal 127.0.0.1', () => safeFetch(url('127.0.0.1')));
await expectBlocked('safeFetch: name resolving to an internal address', () => safeFetch(url('evil.example')));
// Only a dispatcher createGuardedDispatcher marked: a plain Agent is refused at creation, and compose()
// of the guarded one keeps the mark (undici returns a Proxy over the same Agent) and the guard.
try {
  createSafeFetch({ dispatcher: control, fetch: undici.fetch });
  results['safeFetch: a plain Agent refused'] = 'ACCEPTED';
  failures.push('safeFetch: a plain Agent refused');
} catch (error) {
  const refused = String(error.message).includes('createGuardedDispatcher');
  results['safeFetch: a plain Agent refused'] = refused ? 'refused' : String(error);
  if (!refused) failures.push('safeFetch: a plain Agent refused');
}
const composedFetch = createSafeFetch({ dispatcher: routed.compose(undici.interceptors.retry({ maxRetries: 0 })), fetch: undici.fetch, allowedPorts: 'any' });
await expectStatus('safeFetch over compose(): allowed name', () => composedFetch(url('public.example')));
await expectBlocked('safeFetch over compose(): name resolving to an internal address', () => composedFetch(url('evil.example')));

// Allow rules with the consumer's own buildConnector (no loopback wrapper): undici reads lookup only from
// the options a connector was built with, so the rule origin reaching the server proves the per-rule
// connector works with this undici. Another name of the allowed address and the allowed name re-pointed
// (a fresh dispatcher: keep-alive would reuse the connection checked before) are refused.
table['models.internal'] = '127.0.0.1';
table['alias.example'] = '127.0.0.1';
const allow = createAllowRules([{ origin: 'http://models.internal:' + port, addresses: ['127.0.0.1'], label: 'models' }]);
const allowed = createGuardedDispatcher(undici, { allow, resolve, allowedPorts: 'any' });
await expectStatus('allow: the rule origin', () => undici.fetch(url('models.internal'), { dispatcher: allowed }));
await expectStatus('allow: safeFetch takes the rules from the dispatcher', () => createSafeFetch({ dispatcher: allowed, fetch: undici.fetch, allowedPorts: 'any' })(url('models.internal')));
await expectBlocked('allow: another name of the allowed address', () => undici.fetch(url('alias.example'), { dispatcher: allowed }));
table['models.internal'] = '10.1.2.3';
const repointed = createGuardedDispatcher(undici, { allow, resolve, allowedPorts: 'any' });
await expectBlocked('allow: the allowed name re-pointed', () => undici.fetch(url('models.internal'), { dispatcher: repointed }));

// Node's built-in fetch (the undici bundled with Node) with a dispatcher from the consumer's undici.
// It takes a dispatcher of the same or an older undici major only: Node 24 bundles undici 7 and its
// fetch refuses an undici 8 Agent with UND_ERR_INVALID_ARG (any Agent, guarded or not; measured on
// Node 24.11.0 and 24.22.1), Node 26 bundles undici 8 and takes both. Both outcomes are asserted, so
// the README's compatibility line turns red here if either side changes.
const undiciVersion = (await import('undici/package.json', { with: { type: 'json' } })).default.version;
const codeInChain = (error) => {
  for (let e = error; e; e = e.cause) { if (e.code) return e.code; }
  return 'no code: ' + String(error && error.message);
};
const expectCode = async (name, code, run) => {
  try { const response = await run(); results[name] = 'PASSED ' + response.status; }
  catch (error) { results[name] = codeInChain(error); }
  if (results[name] !== code) failures.push(name);
};
let expectedRequests = 7;
if (Number(process.versions.undici.split('.')[0]) >= Number(undiciVersion.split('.')[0])) {
  await expectBlocked('global fetch: literal 127.0.0.1', () => fetch(url('127.0.0.1'), { dispatcher }));
  await expectStatus('global fetch: allowed name', () => fetch(url('public.example'), { dispatcher: routed }));
  await expectBlocked('global fetch: name resolving to an internal address', () => fetch(url('evil.example'), { dispatcher: routed }));
  const globalSafeFetch = createSafeFetch({ dispatcher: routed, allowedPorts: 'any' });
  await expectStatus('safeFetch on the global fetch: allowed name', () => globalSafeFetch(url('public.example')));
  await expectBlocked('safeFetch on the global fetch: literal 127.0.0.1', () => globalSafeFetch(url('127.0.0.1')));
  expectedRequests = 9;
} else {
  await expectCode('global fetch of Node (undici ' + process.versions.undici + '): a plain Agent is refused', 'UND_ERR_INVALID_ARG', () => fetch(url('127.0.0.1'), { dispatcher: control }));
  await expectCode('global fetch of Node (undici ' + process.versions.undici + '): the guarded dispatcher is refused', 'UND_ERR_INVALID_ARG', () => fetch(url('public.example'), { dispatcher: routed }));
}

// The process-wide guard: the built-in fetch and the consumer's undici.fetch without a dispatcher,
// http and https requests without an agent. Node 26 reads a global dispatcher slot that undici 7 alone
// never writes (undici 7.10.0 on Node 26.13.1: the built-in fetch went out unguarded), so this block
// runs on every pair of Node and undici majors; installProcessGuard rejects if its own probes pass.
const getWithoutAgent = (module, target) => new Promise((done, fail) => {
  module.get(target, (response) => { response.resume(); done({ status: response.statusCode, text: async () => '' }); }).on('error', fail);
});
const processGuard = await installProcessGuard(undici, { allowedPorts: 'any' });
await expectBlocked('process guard: the built-in fetch, literal 127.0.0.1', () => fetch(url('127.0.0.1')));
await expectBlocked('process guard: undici.fetch, literal 127.0.0.1', () => undici.fetch(url('127.0.0.1')));
await expectBlocked('process guard: http.get without an agent', () => getWithoutAgent(http, url('127.0.0.1')));
await expectBlocked('process guard: https.get without an agent', () => getWithoutAgent(https, url('127.0.0.1').replace('http:', 'https:')));
processGuard.restore();
await processGuard.dispatcher.close();
await expectStatus('process guard restored: the built-in fetch reaches the server', () => fetch(url('127.0.0.1')));
expectedRequests += 1;

// Exactly the allowed requests reached the server: the control, the allowed names, nothing else.
results['requests at the server'] = requests;
if (requests !== expectedRequests) failures.push('requests at the server');

for (const closable of [control, dispatcher, routed, connected, allowed, repointed]) await closable.destroy();
server.closeAllConnections();
server.close();
console.log(JSON.stringify({ undici: (await import('undici/package.json', { with: { type: 'json' } })).default.version, results, failures }, null, 1));
process.exit(failures.length === 0 ? 0 : 1);
"

failures=0
run_case() {
  local undici_version="$1" typescript="$2"
  local label="undici-${undici_version}-ts-${typescript}"
  local dir="${WORK}/${label}"
  mkdir -p "${dir}/src"
  cat >"${dir}/package.json" <<JSON
{
  "name": "consumer-${label}",
  "private": true,
  "type": "module",
  "dependencies": {
    "@hoshinotatsuya/net-guard": "file:${TARBALL}",
    "undici": "${undici_version}"
  },
  "devDependencies": {
    "@types/node": "24.0.15",
    "typescript": "${typescript}"
  }
}
JSON
  cat >"${dir}/tsconfig.json" <<'JSON'
{
  "compilerOptions": {
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "target": "ES2024",
    "strict": true,
    "skipLibCheck": true,
    "types": ["node"],
    "noEmit": true
  },
  "include": ["src"]
}
JSON
  printf '%s' "${CONSUMER_TS}" >"${dir}/src/consumer.ts"
  printf '%s' "${RUNTIME_MJS}" >"${dir}/runtime.mjs"
  (cd "${dir}" && pnpm install --prefer-offline --silent >"${dir}/install.log" 2>&1) || {
    echo "${label}: install failed"; tail -5 "${dir}/install.log"; failures=$((failures + 1)); return
  }
  if (cd "${dir}" && node_modules/.bin/tsc -p tsconfig.json >"${dir}/tsc.log" 2>&1); then
    echo "${label}: tsc green"
  else
    echo "${label}: tsc RED"; head -8 "${dir}/tsc.log"; failures=$((failures + 1))
  fi
  if (cd "${dir}" && node runtime.mjs >"${dir}/runtime.log" 2>&1); then
    echo "${label}: runtime green"
  else
    echo "${label}: runtime RED"; head -30 "${dir}/runtime.log"; failures=$((failures + 1))
  fi
}

CLIENTS_TS="import axios, { type AxiosInstance } from 'axios';
import got, { type Got } from 'got';
import { createAllowRules, createGuardedAxios, createGuardedGot } from '@hoshinotatsuya/net-guard';

const allow = createAllowRules([{ origin: 'https://models.internal:8443', addresses: ['10.20.0.0/24'] }]);
export const client: AxiosInstance = createGuardedAxios(axios, { allow, timeoutMs: 5_000 }, { baseURL: 'https://api.example.com' });
export const child: AxiosInstance = client.create({ headers: { 'x-a': '1' } });
export const fromInstance: AxiosInstance = createGuardedAxios(axios.create());
export const gotClient: Got = createGuardedGot(got, { allow }, { prefixUrl: 'https://api.example.com', retry: { limit: 0 } });
export const gotPlain: Got = createGuardedGot(got);
export async function use(): Promise<string> {
  const a = await client.get<{ b: string }>('/y');
  const g = await gotClient.get('x').json<{ c: string }>();
  return a.data.b + g.c;
}
// @ts-expect-error a typo in the got defaults is a type error
createGuardedGot(got, {}, { prefixUrll: 'x' });
"

run_clients_case() {
  local axios_version="$1" got_version="$2" typescript="$3"
  local label="axios-${axios_version}-got-${got_version}-ts-${typescript}"
  local dir="${WORK}/${label}"
  mkdir -p "${dir}/src"
  cat >"${dir}/package.json" <<JSON
{
  "name": "consumer-${label}",
  "private": true,
  "type": "module",
  "dependencies": {
    "@hoshinotatsuya/net-guard": "file:${TARBALL}",
    "axios": "${axios_version}",
    "got": "${got_version}"
  },
  "devDependencies": {
    "@types/node": "24.0.15",
    "typescript": "${typescript}"
  }
}
JSON
  cat >"${dir}/tsconfig.json" <<'JSON'
{
  "compilerOptions": {
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "target": "ES2024",
    "strict": true,
    "skipLibCheck": true,
    "types": ["node"],
    "noEmit": true
  },
  "include": ["src"]
}
JSON
  printf '%s' "${CLIENTS_TS}" >"${dir}/src/consumer.ts"
  (cd "${dir}" && pnpm install --prefer-offline --silent >"${dir}/install.log" 2>&1) || {
    echo "${label}: install failed"; tail -5 "${dir}/install.log"; failures=$((failures + 1)); return
  }
  if (cd "${dir}" && node_modules/.bin/tsc -p tsconfig.json >"${dir}/tsc.log" 2>&1); then
    echo "${label}: tsc green"
  else
    echo "${label}: tsc RED"; head -8 "${dir}/tsc.log"; failures=$((failures + 1))
  fi
  if (cd "${dir}" && node "${ROOT}/scripts/client-options-probe.mjs" >"${dir}/runtime.log" 2>&1); then
    echo "${label}: runtime green ($(tail -1 "${dir}/runtime.log"))"
  else
    echo "${label}: runtime RED"; grep -E 'YES|not answered|Error' "${dir}/runtime.log" | head -30; failures=$((failures + 1))
  fi
}

if [[ "${ONLY}" == all || "${ONLY}" == undici ]]; then
  for version in "${UNDICI_VERSIONS[@]}"; do
    run_case "${version}" 6.0.3
  done
  # TypeScript 7 on the latest undici.
  run_case 8.12.4 7.0.2
fi
if [[ "${ONLY}" == all || "${ONLY}" == clients ]]; then
  for client_case in "${CLIENT_CASES[@]}"; do
    # shellcheck disable=SC2086 # three words on purpose
    run_clients_case ${client_case}
  done
fi

if [[ "${failures}" -gt 0 ]]; then
  echo "consumer matrix: ${failures} red"
  exit 1
fi
echo "consumer matrix: all green"
