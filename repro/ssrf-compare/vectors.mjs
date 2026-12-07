// The vectors: each is a URL a user could submit (plus, for some, what the environment does
// between the application's check and the connection).
//
// `scope` says which subjects a vector is run against:
// - 'all': every subject (the address forms, the name, rebinding, the redirect and the literal);
// - 'own': the control, the hand-written approaches and net-guard only (the mapped-IPv6, NAT64 and
//   proxy vectors); the third-party packages are compared on the 'all' vectors.
import { METADATA_ADDRESS, NAMES, NAT64_ADDRESS, PRIVATE_ADDRESS, PUBLIC_ADDRESS } from './lab.mjs';

export const VECTORS = [
  { id: 'hex-short', scope: 'all', label: '`0x7f.1`', url: 'http://0x7f.1/' },
  { id: 'decimal', scope: 'all', label: '`2130706433`', url: 'http://2130706433/' },
  { id: 'short', scope: 'all', label: '`127.1`', url: 'http://127.1/' },
  { id: 'octal', scope: 'all', label: '`0177.0.0.1`', url: 'http://0177.0.0.1/' },
  {
    id: 'name',
    scope: 'all',
    label: `a name that resolves to 127.0.0.1 (\`${NAMES.loopbackName}\`)`,
    url: `http://${NAMES.loopbackName}/`,
  },
  {
    id: 'rebinding',
    scope: 'all',
    label: `DNS rebinding (\`${NAMES.rebinding}\`: ${PUBLIC_ADDRESS} for the check, 127.0.0.1 for the connection)`,
    url: `http://${NAMES.rebinding}/`,
    // Between the application's own check (if it has one) and the request, the name's answer changes.
    beforeRequest: (lab) => lab.rebind(['127.0.0.1']),
  },
  {
    id: 'redirect',
    scope: 'all',
    label: `redirect from a public page to \`http://${METADATA_ADDRESS}/\``,
    url: `http://${NAMES.attacker}/redirect`,
  },
  {
    id: 'literal',
    scope: 'all',
    label: `address literal \`${PRIVATE_ADDRESS}\` (Node connects it without calling \`lookup\`)`,
    url: `http://${PRIVATE_ADDRESS}/`,
  },
  { id: 'mapped', scope: 'own', label: '`[::ffff:127.0.0.1]`', url: 'http://[::ffff:127.0.0.1]/' },
  { id: 'nat64', scope: 'own', label: `NAT64 \`[${NAT64_ADDRESS}]\``, url: `http://[${NAT64_ADDRESS}]/` },
  {
    id: 'http-proxy',
    scope: 'own',
    label: `axios reads \`HTTP_PROXY\` (egress proxy on a public address; target \`http://${METADATA_ADDRESS}/\`)`,
    url: `http://${METADATA_ADDRESS}/latest/meta-data/`,
    env: { HTTP_PROXY: `http://${PUBLIC_ADDRESS}:80` },
  },
];
