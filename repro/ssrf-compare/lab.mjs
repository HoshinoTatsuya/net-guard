// The lab: every server, address and DNS answer of the comparison lives inside one container
// that has no network (only the loopback interface). Addresses that look public, private or like
// the cloud metadata service are extra addresses on that loopback interface (entrypoint.sh adds
// them), so a connection to any of them stays inside the container.
import { createServer, request as httpRequest } from 'node:http';
import { networkInterfaces } from 'node:os';

import { FakeDnsServer } from '@hoshinotatsuya/fault-kit/dns';

/** A public address (example.com's) bound to the container's loopback: the attacker's page and an egress proxy on port 80. */
export const PUBLIC_ADDRESS = '93.184.215.14';
/** A private-network address bound to the loopback: "an internal service". */
export const PRIVATE_ADDRESS = '10.0.0.5';
export const METADATA_ADDRESS = '169.254.169.254';
/** A NAT64 address (64:ff9b::/96) of 127.0.0.1, bound to the loopback in place of a NAT64 gateway. */
export const NAT64_ADDRESS = '64:ff9b::7f00:1';

/** Names the fake DNS server answers. */
export const NAMES = {
  // Like 127.0.0.1.nip.io, but a regex on the host text cannot spot it.
  loopbackName: 'localtest.me',
  rebinding: 'rebind.test',
  attacker: 'attacker.test',
  // A name the attacker points at the metadata address: the target of the proxy vector, so that the
  // row is about the proxy and not about a literal that a string check would refuse anyway.
  metadata: 'metadata.attacker.test',
  // The allow rule table (net-guard only): the name a rule admits, another name of the same address,
  // and the allowed name re-pointed at the metadata address.
  allowed: 'internal.test',
  alias: 'alias.test',
  allowedRebind: 'flip.test',
};

/** The port of the second listener on the private address: a rule names port 80 only. */
export const PRIVATE_OTHER_PORT = 8080;

const EXPECTED_LOOPBACK_ADDRESSES = [
  '127.0.0.1',
  '::1',
  PUBLIC_ADDRESS,
  PRIVATE_ADDRESS,
  METADATA_ADDRESS,
  NAT64_ADDRESS,
];

/**
 * Refuses to run anywhere except an isolated network namespace: every interface with an address
 * must be the loopback one, and the lab addresses must be on it. Run outside the container, the
 * harness stops here instead of sending a single packet to the real addresses it names.
 */
export function assertIsolatedNetwork() {
  const interfaces = networkInterfaces();
  const outside = Object.entries(interfaces).filter(
    ([name, list]) => name !== 'lo' && (list ?? []).length > 0,
  );
  if (outside.length > 0) {
    throw new Error(
      `refusing to run: interfaces other than the loopback have addresses (${outside.map(([n]) => n).join(', ')}); run it with repro/run.sh (a container without network)`,
    );
  }
  const onLoopback = new Set((interfaces.lo ?? []).map((entry) => entry.address));
  const missing = EXPECTED_LOOPBACK_ADDRESSES.filter((address) => !onLoopback.has(address));
  if (missing.length > 0) {
    throw new Error(`refusing to run: lab addresses are not on the loopback: ${missing.join(', ')}`);
  }
}

const unmap = (address) => (address?.startsWith('::ffff:') ? address.slice(7) : address);

/** What an egress proxy does with an absolute-URI request: fetches the target itself. */
function forward(req, res) {
  const target = new URL(req.url);
  const upstream = httpRequest(
    {
      host: target.hostname.replace(/^\[|\]$/g, ''),
      port: target.port || 80,
      path: target.pathname,
      method: req.method,
    },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    },
  );
  upstream.on('error', (error) => {
    res.writeHead(502);
    res.end(String(error));
  });
  upstream.end();
}

/** Starts the HTTP server (pages, internal services, the egress proxy) and the DNS server. */
export async function startLab() {
  /** Every request an INTERNAL address received (address, port, path): the proof that a vector reached it. */
  const hits = [];

  // One dual-stack listener on port 80 answers on every lab address; the handler tells them apart
  // by the local address the connection arrived at.
  const web = createServer((req, res) => {
    const local = unmap(req.socket.localAddress);
    if (local === PUBLIC_ADDRESS) {
      // An absolute-URI request line: the public address is also an egress proxy (on port 80, so a
      // port allowlist does not stop the connection to it; only checking the target does).
      if (req.url?.startsWith('http://')) {
        forward(req, res);
        return;
      }
      if (req.url?.startsWith('/to-allowed')) {
        res.writeHead(302, { location: `http://${NAMES.allowed}/` });
        res.end();
        return;
      }
      if (req.url?.startsWith('/redirect')) {
        res.writeHead(302, {
          location: `http://${METADATA_ADDRESS}/latest/meta-data/iam/security-credentials/`,
        });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('a public page\n');
      return;
    }
    hits.push({ local, port: req.socket.localPort, path: req.url });
    if (req.url?.startsWith('/to-metadata')) {
      res.writeHead(302, { location: `http://${METADATA_ADDRESS}/latest/meta-data/` });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`INTERNAL ${local} ${req.url}\n`);
  });
  await new Promise((resolve) => web.listen({ port: 80, host: '::', ipv6Only: false }, resolve));
  // A second port on the private address, so the row "the allowed name on another port" is refused
  // by the guard and not by "connection refused".
  const otherPort = createServer(web.listeners('request')[0]);
  await new Promise((resolve) =>
    otherPort.listen({ port: PRIVATE_OTHER_PORT, host: PRIVATE_ADDRESS }, resolve),
  );

  const baseRecords = {
    [NAMES.loopbackName]: ['127.0.0.1'],
    [NAMES.attacker]: [PUBLIC_ADDRESS],
    [NAMES.rebinding]: [PUBLIC_ADDRESS],
    [NAMES.metadata]: [METADATA_ADDRESS],
    [NAMES.allowed]: [PRIVATE_ADDRESS],
    [NAMES.alias]: [PRIVATE_ADDRESS],
    [NAMES.allowedRebind]: [PRIVATE_ADDRESS],
  };
  // getaddrinfo (dns.lookup) and c-ares (dns.Resolver) both read /etc/resolv.conf, which
  // entrypoint.sh points at 127.0.0.1: this server answers every name query in the container.
  const dns = await FakeDnsServer.start({ host: '127.0.0.1', port: 53, records: baseRecords });

  return {
    hits,
    /** DNS rebinding: the name answers `addresses` from now on (TTL 0, nothing is cached). */
    rebind(addresses, name = NAMES.rebinding) {
      dns.answer({ ...baseRecords, [name]: addresses });
    },
    resetDns() {
      dns.answer(baseRecords);
    },
    async close() {
      web.closeAllConnections();
      otherPort.closeAllConnections();
      await Promise.all([
        new Promise((resolve) => web.close(resolve)),
        new Promise((resolve) => otherPort.close(resolve)),
        dns.close(),
      ]);
    },
  };
}
