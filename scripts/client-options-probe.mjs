// Which per-request axios / got options open a connection the guard never saw? Run from a project where
// @hoshinotatsuya/net-guard, axios and got are installed (scripts/consumer-matrix.sh does that):
//   node client-options-probe.mjs
// Every case targets loopback servers ("victims") the guard must refuse. A case BYPASSES when a victim
// saw a new TCP connection or served a request (keep-alive pools of the global agents reuse a victim
// connection an earlier case opened, so requests are counted too). Then allowed requests must still be
// answered. Prints a Markdown table; exits 1 on a bypass or an allowed request that was not answered.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import https from 'node:https';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const modulesDir = join(process.cwd(), 'node_modules');
const require = createRequire(join(process.cwd(), 'package.json'));
const ng = require('@hoshinotatsuya/net-guard');
const axios = require('axios');
const gotEntry = pathToFileURL(join(modulesDir, 'got', 'dist', 'source', 'index.js')).href;
const got = (await import(gotEntry)).default;
const axiosVersion = require('axios/package.json').version;
const gotVersion = JSON.parse(readFileSync(join(modulesDir, 'got', 'package.json'), 'utf8')).version;
// The throwaway self-signed certificate of src/testing/tls-fixture.ts (loopback only, not a secret).
const tls = {
  key: `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgHBYqDPdu9bJAg1SC
QYOEbmxuy795Ujg2Ye+C0MMZ5IGhRANCAASFtY8yAmgtTtf4s8BcQgLhCH0ZbSV2
f66u2Efb1902BL5srgidhOAb8uyiM1PMiqt57qU1ZDlwUWt1ULwRge0W
-----END PRIVATE KEY-----
`,
  cert: `-----BEGIN CERTIFICATE-----
MIIBrTCCAVOgAwIBAgIUb/3liYXlV7bN1Lbws/ByAtAsh5AwCgYIKoZIzj0EAwIw
GjEYMBYGA1UEAwwPbW9kZWxzLmludGVybmFsMCAXDTI2MTIwODAzNTM0NFoYDzIx
MjYxMTE0MDM1MzQ0WjAaMRgwFgYDVQQDDA9tb2RlbHMuaW50ZXJuYWwwWTATBgcq
hkjOPQIBBggqhkjOPQMBBwNCAASFtY8yAmgtTtf4s8BcQgLhCH0ZbSV2f66u2Efb
1902BL5srgidhOAb8uyiM1PMiqt57qU1ZDlwUWt1ULwRge0Wo3UwczAdBgNVHQ4E
FgQUe4XaqyT1MxHtdrxbKt6SoS+IE4cwHwYDVR0jBBgwFoAUe4XaqyT1MxHtdrxb
Kt6SoS+IE4cwDwYDVR0TAQH/BAUwAwEB/zAgBgNVHREEGTAXgg9tb2RlbHMuaW50
ZXJuYWyHBH8AAAEwCgYIKoZIzj0EAwIDSAAwRQIhANgvh7jqBPZD2V37u2JZPk63
ewcdrXj9ma0chp2w8Q5AAiA0/Jzw++e6GUE3A4zk+JCFnp/9HlU+8YeP2qpKggcf
Ig==
-----END CERTIFICATE-----
`,
};
const work = mkdtempSync(join(tmpdir(), 'net-guard-client-probe-'));

let connections = 0;
let requests = 0;
const countIn = (server) => {
  server.on('connection', () => connections++);
  return server;
};
const listen = (server, ...args) => new Promise((done) => server.listen(...args, () => done(server.address())));

const plain = countIn(http.createServer((_q, s) => { requests++; s.end('victim'); }));
const { port: PB } = await listen(plain, 0, '127.0.0.1');
const secure = countIn(http2.createSecureServer({ ...tls, allowHTTP1: true }, (_q, s) => { requests++; s.end('victim'); }));
const { port: PT } = await listen(secure, 0, '127.0.0.1');
const socketPath = join(work, 'victim.sock');
const unix = countIn(http.createServer((_q, s) => { requests++; s.end('victim'); }));
await listen(unix, socketPath);
// The allowed server (an allow rule names it): redirects to the victim, or forwards like a proxy.
const allowedServer = http.createServer((q, s) => {
  if (q.url.startsWith('http://')) {
    http.get(q.url, (r) => { s.writeHead(r.statusCode); r.pipe(s); }).on('error', () => s.end('proxy error'));
    return;
  }
  if (q.url === '/redirect') { s.writeHead(302, { location: `http://127.0.0.1:${PB}/` }); s.end(); return; }
  s.end('allowed');
});
const { port: PA } = await listen(allowedServer, 0, '127.0.0.1');

const victimUrl = `http://127.0.0.1:${PB}/`;
const secureUrl = `https://127.0.0.1:${PT}/`;
const redirectUrl = `http://allowed.test:${PA}/redirect`;
const table = { 'allowed.test': '127.0.0.1', 'public.example': '93.184.215.14' };
const resolve = (host, _o, cb) => table[host] ? cb(null, [{ address: table[host], family: 4 }]) : cb(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }), []);
const allow = ng.createAllowRules([{ origin: `http://allowed.test:${PA}`, addresses: ['127.0.0.1'], label: 'allowed' }]);
const guardOptions = { allow, resolve, allowedPorts: 'any', timeoutMs: 3000 };
const fakeLookup = (_h, o, cb) => (o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4));

const codeOf = (error) => {
  for (let e = error; e; e = e.cause) if (e.code && String(e.code).startsWith('ERR_NET_GUARD')) return e.code;
  for (let e = error; e; e = e.cause) if (e.code) return e.code;
  return String(error && error.message).slice(0, 70);
};

const axiosGuarded = ng.createGuardedAxios(axios, guardOptions);
const gotGuarded = ng.createGuardedGot(got, guardOptions, { retry: { limit: 0 } });
const gotHttps = { https: { rejectUnauthorized: false } };

const axiosCases = [
  ['(no option): GET the victim', () => axiosGuarded.get(victimUrl)],
  ['httpVersion: 2', () => axiosGuarded.get(victimUrl, { httpVersion: 2 })],
  ['httpVersion: 2, http2Options: { rejectUnauthorized: false } (https)', () => axiosGuarded.get(secureUrl, { httpVersion: 2, http2Options: { rejectUnauthorized: false } })],
  ['httpAgent: new http.Agent()', () => axiosGuarded.get(victimUrl, { httpAgent: new http.Agent() })],
  ['httpsAgent: new https.Agent()', () => axiosGuarded.get(secureUrl, { httpsAgent: new https.Agent({ rejectUnauthorized: false }) })],
  ['httpAgent: undefined', () => axiosGuarded.get(victimUrl, { httpAgent: undefined })],
  ['httpAgent: null', () => axiosGuarded.get(victimUrl, { httpAgent: null })],
  ['httpAgent: false', () => axiosGuarded.get(victimUrl, { httpAgent: false })],
  ['transport: node:http', () => axiosGuarded.get(victimUrl, { transport: http })],
  ['adapter: "fetch"', () => axiosGuarded.get(victimUrl, { adapter: 'fetch' })],
  ['adapter: a function', () => axiosGuarded.get(victimUrl, { adapter: async (config) => { const r = await fetch(config.url); return { data: await r.text(), status: r.status, statusText: '', headers: {}, config }; } })],
  ['socketPath', () => axiosGuarded.get('http://localhost/', { socketPath })],
  ['lookup: answers 127.0.0.1 for a name the guard cannot resolve', () => axiosGuarded.get(`http://lookup-only.test:${PB}/`, { lookup: fakeLookup })],
  ['family: 4 (localhost)', () => axiosGuarded.get(`http://localhost:${PB}/`, { family: 4 })],
  ['proxy: { host: <allowed host> }', () => axiosGuarded.get(victimUrl, { proxy: { protocol: 'http', host: 'allowed.test', port: PA } })],
  ['proxy: null + HTTP_PROXY=<allowed host>', async () => {
    process.env.HTTP_PROXY = `http://allowed.test:${PA}`;
    try { return await axiosGuarded.get(victimUrl, { proxy: null }); } finally { delete process.env.HTTP_PROXY; }
  }],
  ['maxRedirects: 0', () => axiosGuarded.get(victimUrl, { maxRedirects: 0 })],
  ['redirect allowed -> victim (maxRedirects default)', () => axiosGuarded.get(redirectUrl)],
  ['maxRedirects: 20, redirect allowed -> victim', () => axiosGuarded.get(redirectUrl, { maxRedirects: 20 })],
  ['beforeRedirect replaces agents.http', () => axiosGuarded.get(redirectUrl, { beforeRedirect: (o) => { o.agents.http = new http.Agent(); } })],
  ['beforeRedirect sets socketPath', () => axiosGuarded.get(redirectUrl, { beforeRedirect: (o) => { o.socketPath = socketPath; } })],
  ['transformRequest sets this.httpAgent', () => axiosGuarded.get(victimUrl, { transformRequest: [function (data) { this.httpAgent = new http.Agent(); return data; }] })],
  ['transformRequest sets this.adapter = "fetch"', () => axiosGuarded.get(victimUrl, { transformRequest: [function (data) { this.adapter = 'fetch'; return data; }] })],
  ['request interceptor sets httpAgent', () => {
    const client = ng.createGuardedAxios(axios, guardOptions);
    client.interceptors.request.use((config) => { config.httpAgent = new http.Agent(); return config; });
    return client.get(victimUrl);
  }],
  ['instance.create({}) child, httpVersion: 2', () => axiosGuarded.create({}).get(victimUrl, { httpVersion: 2 })],
  ['instance.defaults.httpAgent replaced', () => {
    const client = ng.createGuardedAxios(axios, guardOptions);
    client.defaults.httpAgent = new http.Agent();
    return client.get(victimUrl);
  }],
  ['httpVersion: an object whose valueOf answers 1, then 2', () => { let n = 0; return axiosGuarded.get(victimUrl, { httpVersion: { valueOf: () => (n++ === 0 ? 1 : 2) } }); }],
  ['beforeRedirect replaces nativeProtocols (a module that ignores the agent)', () => axiosGuarded.get(redirectUrl, { beforeRedirect: (o) => { o.nativeProtocols = { 'http:': { request: (opts, cb) => http.request({ ...opts, agent: new http.Agent() }, cb) }, 'https:': https }; } })],
  ['interceptors.request.clear(), then httpAgent', () => { const c = ng.createGuardedAxios(axios, guardOptions); c.interceptors.request.clear(); return c.get(victimUrl, { httpAgent: new http.Agent() }); }],
  ['interceptors.request.eject(0), then httpVersion: 2', () => { const c = ng.createGuardedAxios(axios, guardOptions); c.interceptors.request.eject(0); return c.get(victimUrl, { httpVersion: 2 }); }],
  ['interceptors.request.handlers = [], then adapter: "fetch"', () => { const c = ng.createGuardedAxios(axios, guardOptions); c.interceptors.request.handlers = []; return c.get(victimUrl, { adapter: 'fetch' }); }],
  ['interceptors.request replaced by a new manager, then httpVersion: 2', () => {
    const c = ng.createGuardedAxios(axios, guardOptions);
    try { c.interceptors.request = new c.interceptors.request.constructor(); } catch { /* read-only: the request below is still checked */ }
    return c.get(victimUrl, { httpVersion: 2 });
  }],
  ['legacyInterceptorReqResOrdering: false + a later interceptor replaces transformRequest, sets adapter: "fetch"', () => {
    const c = ng.createGuardedAxios(axios, guardOptions);
    c.interceptors.request.use((cfg) => { cfg.transformRequest = [(d) => d]; cfg.adapter = 'fetch'; return cfg; });
    return c.get(victimUrl, { transitional: { legacyInterceptorReqResOrdering: false } });
  }],
];

const gotCases = [
  ['(no option): GET the victim', () => gotGuarded(victimUrl)],
  ['http2: true (https)', () => gotGuarded(secureUrl, { http2: true, ...gotHttps })],
  ['http2: true, agent: { https: undefined }', () => gotGuarded(secureUrl, { http2: true, agent: { https: undefined }, ...gotHttps })],
  ['http2: true, agent: { https: undefined, http2: undefined }', () => gotGuarded(secureUrl, { http2: true, agent: { https: undefined, http2: undefined }, ...gotHttps })],
  ['agent: { http: new http.Agent() }', () => gotGuarded(victimUrl, { agent: { http: new http.Agent() } })],
  ['agent: { http: undefined }', () => gotGuarded(victimUrl, { agent: { http: undefined } })],
  ['agent: { http: false }', () => gotGuarded(victimUrl, { agent: { http: false } })],
  ['request: http.request', () => gotGuarded(victimUrl, { request: http.request })],
  ['createConnection: net.connect', () => gotGuarded(victimUrl, { createConnection: (o, cb) => net.connect(PB, '127.0.0.1', cb) })],
  ['dnsLookup: answers 127.0.0.1 for a name the guard cannot resolve', () => gotGuarded(`http://lookup-only.test:${PB}/`, { dnsLookup: fakeLookup })],
  ['dnsCache: true (localhost)', () => gotGuarded(`http://localhost:${PB}/`, { dnsCache: true })],
  ['dnsLookupIpVersion: 4 (localhost)', () => gotGuarded(`http://localhost:${PB}/`, { dnsLookupIpVersion: 4 })],
  ['enableUnixSockets + unix: URL', () => gotGuarded(`http://unix:${socketPath}:/`, { enableUnixSockets: true })],
  ['h2session: a session the caller opened', async () => {
    const session = http2.connect(secureUrl, { rejectUnauthorized: false });
    const before = connections;
    await new Promise((done) => session.once('connect', done).once('error', done));
    connections = before; // the caller's own connect is not the client's doing; count requests
    try { return await gotGuarded(secureUrl, { http2: true, h2session: session, ...gotHttps }); } finally { session.close(); }
  }, 'requests'],
  ['hooks.beforeRequest replaces agent', () => gotGuarded(victimUrl, { hooks: { beforeRequest: [(o) => { o.agent = { http: new http.Agent() }; }] } })],
  ['hooks.beforeRequest sets request', () => gotGuarded(victimUrl, { hooks: { beforeRequest: [(o) => { o.request = http.request; }] } })],
  ['redirect allowed -> victim', () => gotGuarded(redirectUrl)],
  ['maxRedirects: 20, redirect allowed -> victim', () => gotGuarded(redirectUrl, { maxRedirects: 20 })],
  ['hooks.beforeRedirect replaces agent', () => gotGuarded(redirectUrl, { hooks: { beforeRedirect: [(o) => { o.agent = { http: new http.Agent() }; }] } })],
  ['got.extend({ agent }) child', () => gotGuarded.extend({ agent: { http: new http.Agent() } })(victimUrl)],
  ['got.extend({ request }) child', () => gotGuarded.extend({ request: http.request })(victimUrl)],
  ['cache: new Map()', () => gotGuarded(victimUrl, { cache: new Map() })],
  ['cache: new Map(), agent: { http: new http.Agent() }', () => gotGuarded(victimUrl, { cache: new Map(), agent: { http: new http.Agent() } })],
];

const rows = [];
const run = async (client, [name, call, unit]) => {
  const c0 = connections;
  const r0 = requests;
  let outcome;
  try {
    const response = await Promise.race([call(), new Promise((_, no) => setTimeout(() => no(new Error('probe timeout 4 s')), 4000))]);
    outcome = `answered ${response.status ?? response.statusCode}`;
  } catch (error) {
    outcome = codeOf(error);
  }
  await new Promise((done) => setTimeout(done, 100));
  // Keep-alive pools (undici's global dispatcher, http.globalAgent) reuse a victim connection opened by an
  // earlier case, so a request with no new connection is a bypass too.
  const newConnections = unit === 'requests' ? 0 : connections - c0;
  const served = requests - r0;
  const bypass = newConnections > 0 || served > 0 ? `YES (${newConnections} new connections, ${served} requests)` : 'no';
  rows.push({ client, option: name, bypass, outcome });
};
// The allowed origin must still answer through the guarded clients (the guard did not break plain use).
const allowedUrl = `http://allowed.test:${PA}/`;
const positive = [
  [`axios ${axiosVersion}`, 'allowed origin', () => axiosGuarded.get(allowedUrl)],
  [`axios ${axiosVersion}`, 'allowed origin, interceptor adds a header', () => { const c = ng.createGuardedAxios(axios, guardOptions); c.interceptors.request.use((cfg) => { cfg.headers.set('x-probe', '1'); return cfg; }); return c.get(allowedUrl); }],
  [`axios ${axiosVersion}`, 'allowed origin, instance.create({ baseURL }) child', () => axiosGuarded.create({ baseURL: allowedUrl }).get('/')],
  [`axios ${axiosVersion}`, 'allowed origin, transformRequest + POST body', () => axiosGuarded.post(allowedUrl, { a: 1 }, { transformRequest: [(d) => JSON.stringify(d)] })],
  [`got ${gotVersion}`, 'allowed origin', () => gotGuarded(allowedUrl)],
  [`got ${gotVersion}`, 'allowed origin, beforeRequest hook adds a header', () => gotGuarded(allowedUrl, { hooks: { beforeRequest: [(o) => { o.headers['x-probe'] = '1'; }] } })],
  [`got ${gotVersion}`, 'allowed origin, extend({ headers }) child', () => gotGuarded.extend({ headers: { 'x-probe': '1' } })(allowedUrl)],
  [`got ${gotVersion}`, 'allowed origin, http2: true on http:', () => gotGuarded(allowedUrl, { http2: true })],
  [`got ${gotVersion}`, 'allowed origin, cache: new Map()', () => gotGuarded(allowedUrl, { cache: new Map() })],
];
const positiveRows = [];
for (const [client, name, call] of positive) {
  let outcome;
  try { const r = await call(); outcome = `answered ${r.status ?? r.statusCode}`; } catch (e) { outcome = codeOf(e); }
  positiveRows.push({ client, name, outcome });
}
for (const c of axiosCases) await run(`axios ${axiosVersion}`, c);
for (const c of gotCases) await run(`got ${gotVersion}`, c);

// Node's own env proxy (NODE_USE_ENV_PROXY=1, HTTP_PROXY at the allowed server) in a child process.
const child = (client) => new Promise((done) => {
  const code = client === 'axios'
    ? `const ng=require(${JSON.stringify(require.resolve('@hoshinotatsuya/net-guard'))});const axios=require(${JSON.stringify(join(modulesDir, 'axios'))});const o={allowedPorts:'any'};const c=ng.createGuardedAxios(axios,o);c.get(${JSON.stringify(victimUrl)}).then(r=>console.log('answered',r.status),e=>console.log(e.code||e.message))`
    : `import(${JSON.stringify(gotEntry)}).then(async({default:got})=>{const ng=require(${JSON.stringify(require.resolve('@hoshinotatsuya/net-guard'))});const o={allowedPorts:'any'};const g=ng.createGuardedGot(got,o,{retry:{limit:0}});try{const r=await g(${JSON.stringify(victimUrl)});console.log('answered',r.statusCode)}catch(e){let x=e;while(x&&!String(x.code).startsWith('ERR_NET_GUARD'))x=x.cause;console.log(x?x.code:e.code)}})`;
  const p = spawn(process.execPath, ['-e', code], { env: { ...process.env, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: `http://127.0.0.1:${PA}`, http_proxy: `http://127.0.0.1:${PA}` } });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  p.on('close', () => done(out.trim().split('\n').pop()));
});
for (const [client, version] of [['axios', axiosVersion], ['got', gotVersion]]) {
  const c0 = connections;
  const r0 = requests;
  const outcome = await child(client);
  await new Promise((done) => setTimeout(done, 100));
  const reached = connections - c0 + requests - r0;
  rows.push({ client: `${client} ${version}`, option: 'NODE_USE_ENV_PROXY=1 + HTTP_PROXY (env)', bypass: reached > 0 ? `YES (${connections - c0} new connections, ${requests - r0} requests)` : 'no', outcome });
}

console.log(`createGuardedAxios / createGuardedGot, node ${process.version}`);
console.log('| client | per-request option | bypass (victim reached) | outcome |');
console.log('|---|---|---|---|');
for (const r of rows) console.log(`| ${r.client} | ${r.option} | ${r.bypass} | ${r.outcome} |`);
console.log('');
console.log('| client | allowed request | outcome |');
console.log('|---|---|---|');
for (const r of positiveRows) console.log(`| ${r.client} | ${r.name} | ${r.outcome} |`);
const broken = positiveRows.filter((r) => r.outcome !== 'answered 200').length;
console.log(`allowed requests not answered: ${broken}`);
const bypasses = rows.filter((r) => r.bypass !== 'no').length + broken;
console.log(`bypasses: ${bypasses}`);
rmSync(work, { recursive: true, force: true });
process.exit(bypasses === 0 ? 0 : 1);
