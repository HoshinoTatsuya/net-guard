'use strict';
/**
 * A DNS server that never answers, except for one legitimate name: accepts queries on
 * 127.0.0.1:53 (UDP and TCP) and stays silent, so every other name lookup hangs until the
 * resolver timeout. `good.example` is answered (A `93.184.215.14`, an empty AAAA answer, TTL 0):
 * the `neighbour` rows of `dns-threadpool.cjs` resolve it while a silent name is pending. Needed
 * by that measurement in a container without network: not a single packet leaves.
 */
const dgram = require('node:dgram');
const net = require('node:net');

/** The one name this server answers, and its address. */
const ANSWERED = { name: 'good.example', address: [93, 184, 215, 14] };
const TYPE_A = 1;

/** The question of a query: the name (lower case) and where the question section ends. */
function readQuestion(message) {
  const labels = [];
  let offset = 12;
  while (offset < message.length && message[offset] !== 0) {
    const length = message[offset];
    labels.push(message.subarray(offset + 1, offset + 1 + length).toString('ascii'));
    offset += length + 1;
  }
  const end = offset + 5; // the zero label, QTYPE and QCLASS
  return { name: labels.join('.').toLowerCase(), type: message.readUInt16BE(offset + 1), end };
}

/** An answer to the query for the answered name: the address for A, no records for any other type. */
function answer(message, question) {
  const header = Buffer.alloc(12);
  message.copy(header, 0, 0, 2); // ID
  header.writeUInt16BE(0x8180, 2); // response, recursion desired and available, NOERROR
  header.writeUInt16BE(1, 4); // QDCOUNT
  const withAddress = question.type === TYPE_A;
  header.writeUInt16BE(withAddress ? 1 : 0, 6); // ANCOUNT
  const parts = [header, message.subarray(12, question.end)];
  if (withAddress) {
    // A pointer to the name in the question, type A, class IN, TTL 0, four bytes of address.
    parts.push(Buffer.from([0xc0, 0x0c, 0, TYPE_A, 0, 1, 0, 0, 0, 0, 0, 4, ...ANSWERED.address]));
  }
  return Buffer.concat(parts);
}

const udp = dgram.createSocket('udp4');
let received = 0;
let answered = 0;
udp.on('message', (message, remote) => {
  received++;
  if (message.length < 17) {
    return;
  }
  const question = readQuestion(message);
  if (question.name !== ANSWERED.name) {
    return;
  }
  answered++;
  udp.send(answer(message, question), remote.port, remote.address);
});
udp.bind(53, '127.0.0.1', () => {
  // TCP in case the resolver switches to TCP: the connection is accepted and stays silent.
  net.createServer(() => {}).listen(53, '127.0.0.1', () => {
    process.stdout.write('blackhole ready\n');
  });
});
process.on('SIGTERM', () => {
  process.stdout.write(`blackhole received ${received}, answered ${answered}\n`);
  process.exit(0);
});
