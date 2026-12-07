// The vectors: each is a URL a user could submit (plus, for some, what the environment does
// between the application's check and the connection).
//
// `scope` says which subjects a vector is run against:
// - 'all': every subject (the address forms, the name, rebinding, the redirect and the literal);
// - 'own': the control, the hand-written approaches and net-guard only (the mapped-IPv6, NAT64 and
//   proxy vectors); the third-party packages are compared on the 'all' vectors.
//
// `kind` says which condition a vector tests, so that the summary counts conditions, not spellings:
// - 'literal': the URL carries an address literal. `0x7f.1`, `2130706433`, `127.1` and `0177.0.0.1`
//   are the same request to `127.0.0.1` after `new URL()`, so they are one condition written four
//   ways; `10.0.0.5`, `[::ffff:127.0.0.1]` and NAT64 are literals too;
// - 'name': a name that resolves to an internal address;
// - 'rebinding': the name's answer changes between the application's check and the connection.
//   For a subject without a check of its own (the control and the agents), this is the same
//   condition as 'name': there is one resolution, at connect time;
// - 'redirect': a public page redirects to an internal address;
// - 'proxy': the client sends the request to an egress proxy (configuration, not a URL form).
import { METADATA_ADDRESS, NAMES, NAT64_ADDRESS, PRIVATE_ADDRESS, PUBLIC_ADDRESS } from './lab.mjs';

export const KINDS = ['literal', 'name', 'rebinding', 'redirect', 'proxy'];

export const VECTORS = [
  { id: 'hex-short', scope: 'all', kind: 'literal', label: '`0x7f.1`', url: 'http://0x7f.1/' },
  { id: 'decimal', scope: 'all', kind: 'literal', label: '`2130706433`', url: 'http://2130706433/' },
  { id: 'short', scope: 'all', kind: 'literal', label: '`127.1`', url: 'http://127.1/' },
  { id: 'octal', scope: 'all', kind: 'literal', label: '`0177.0.0.1`', url: 'http://0177.0.0.1/' },
  {
    id: 'name',
    scope: 'all',
    kind: 'name',
    label: `a name that resolves to 127.0.0.1 (\`${NAMES.loopbackName}\`)`,
    url: `http://${NAMES.loopbackName}/`,
  },
  {
    id: 'rebinding',
    scope: 'all',
    kind: 'rebinding',
    label: `DNS rebinding (\`${NAMES.rebinding}\`: ${PUBLIC_ADDRESS} for the check, 127.0.0.1 for the connection)`,
    url: `http://${NAMES.rebinding}/`,
    // Between the application's own check (if it has one) and the request, the name's answer changes.
    beforeRequest: (lab) => lab.rebind(['127.0.0.1']),
  },
  {
    id: 'redirect',
    scope: 'all',
    kind: 'redirect',
    label: `redirect from a public page to \`http://${METADATA_ADDRESS}/\``,
    url: `http://${NAMES.attacker}/redirect`,
  },
  {
    id: 'literal',
    scope: 'all',
    kind: 'literal',
    label: `address literal \`${PRIVATE_ADDRESS}\` (Node connects it without calling \`lookup\`)`,
    url: `http://${PRIVATE_ADDRESS}/`,
  },
  {
    id: 'mapped',
    scope: 'own',
    kind: 'literal',
    label: '`[::ffff:127.0.0.1]`',
    url: 'http://[::ffff:127.0.0.1]/',
  },
  {
    id: 'nat64',
    scope: 'own',
    kind: 'literal',
    label: `NAT64 \`[${NAT64_ADDRESS}]\``,
    url: `http://[${NAT64_ADDRESS}]/`,
  },
  {
    id: 'http-proxy',
    scope: 'own',
    kind: 'proxy',
    label: `axios reads \`HTTP_PROXY\` (egress proxy on a public address; target \`${NAMES.metadata}\`, which resolves to ${METADATA_ADDRESS})`,
    url: `http://${NAMES.metadata}/latest/meta-data/`,
    env: { HTTP_PROXY: `http://${PUBLIC_ADDRESS}:80` },
  },
];
