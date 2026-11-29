'use strict';
/**
 * A DNS server that never answers: accepts queries on 127.0.0.1:53 (UDP and TCP) and
 * stays silent. Needed by the `dns-threadpool.cjs` measurement in a container without network: every
 * name lookup hangs until the resolver timeout, not a single packet leaves.
 */
const dgram = require('node:dgram');
const net = require('node:net');

const udp = dgram.createSocket('udp4');
let received = 0;
udp.on('message', () => {
  received++;
});
udp.bind(53, '127.0.0.1', () => {
  // TCP in case the resolver switches to TCP: the connection is accepted and stays silent.
  net.createServer(() => {}).listen(53, '127.0.0.1', () => {
    process.stdout.write('blackhole ready\n');
  });
});
process.on('SIGTERM', () => {
  process.stdout.write(`blackhole received ${received}\n`);
  process.exit(0);
});
