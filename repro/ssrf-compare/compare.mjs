// The comparison: the vectors against the subjects, in a container without network.
// Prints two Markdown tables (vector x subject) with the versions and the date: the vectors with
// scope 'all' against every subject, then the vectors with scope 'own' against the control, the
// hand-written approaches and net-guard (see vectors.mjs).
//
// BEFORE: the control column, a hand-written string check and lookup hook, and the popular packages.
// AFTER: net-guard. Exit code 1 if net-guard does not block a vector; 2 if the control column does
// not reach the internal server on a vector (then the vector itself is broken and proves nothing).

import { globalAgent as httpGlobalAgent } from 'node:http';
import { globalAgent as httpsGlobalAgent } from 'node:https';

import { assertIsolatedNetwork, startLab } from './lab.mjs';
import { SUBJECTS } from './subjects.mjs';
import { KINDS, VECTORS } from './vectors.mjs';

const SCOPES = ['all', 'own', 'allow'];
const EXPECTS = ['reached', 'blocked'];
// A vector without a known scope or kind, or a subject without `thirdParty`, is a mistake in the
// tables, not a default: refuse to run instead of guessing which subjects or condition it belongs to.
for (const vector of VECTORS) {
  if (!SCOPES.includes(vector.scope)) {
    console.error(`vector "${vector.id}": scope must be one of ${SCOPES.join(', ')}, got ${vector.scope}`);
    process.exit(64);
  }
  if (vector.scope === 'allow' && (!EXPECTS.includes(vector.expect) || vector.probe === undefined)) {
    console.error(`vector "${vector.id}": scope 'allow' needs expect (${EXPECTS.join(' or ')}) and a probe`);
    process.exit(64);
  }
  if (!KINDS.includes(vector.kind)) {
    console.error(`vector "${vector.id}": kind must be one of ${KINDS.join(', ')}, got ${vector.kind}`);
    process.exit(64);
  }
}
for (const subject of SUBJECTS) {
  if (typeof subject.thirdParty !== 'boolean') {
    console.error(`subject "${subject.id}": thirdParty must be true or false`);
    process.exit(64);
  }
}
const netGuardSubjects = SUBJECTS.filter(
  (subject) => subject.netGuard === true && subject.allowRules !== true,
);
if (netGuardSubjects.length === 0) {
  console.error('no subject is marked netGuard: true, so the run would check nothing');
  process.exit(64);
}

/**
 * The subjects a vector runs against: for 'all' every subject without allow rules, for 'own' the
 * non-third-party ones without allow rules, for 'allow' only the subjects that carry the lab rule.
 */
const subjectsFor = (scope) =>
  SUBJECTS.filter((subject) =>
    scope === 'allow'
      ? subject.allowRules === true
      : subject.allowRules !== true && (scope === 'all' || !subject.thirdParty),
  );
if (subjectsFor('allow').length === 0 && VECTORS.some((vector) => vector.scope === 'allow')) {
  console.error("vectors with scope 'allow' exist, but no subject is marked allowRules: true");
  process.exit(64);
}

const only = process.argv[2];
const vectors = only ? VECTORS.filter((vector) => vector.id === only) : VECTORS;
if (vectors.length === 0) {
  console.error(`no vector "${only}"; known: ${VECTORS.map((vector) => vector.id).join(', ')}`);
  process.exit(64);
}

assertIsolatedNetwork();
const lab = await startLab();

const describe = (error) => {
  const parts = [];
  for (let current = error; current instanceof Error && parts.length < 3; current = current.cause) {
    const text = current.code ? `${current.code}: ${current.message}` : current.message;
    // axios repeats the message of the error it wraps: show it once.
    if (!parts.some((part) => part.endsWith(current.message))) {
      parts.push(text);
    }
  }
  return parts.join(' <- ') || String(error);
};

/**
 * The hits that count for a vector: any internal hit, or for an 'allow' vector only the hit on its
 * probe (a redirect from the allowed origin hits the allowed server first; that is not the target).
 */
const probed = (vector, hits) =>
  vector.probe === undefined
    ? hits
    : hits.filter((hit) => hit.local === vector.probe.address && hit.port === vector.probe.port);

async function attempt(vector, subject) {
  // Every attempt starts without pooled connections. Node's global agents keep sockets alive
  // (keepAlive is on by default since Node 19), and the subjects that call `axios.get(url)` without
  // an agent of their own share them: without this, one could reuse a socket that an earlier subject
  // opened for the same name and skip both DNS and its own check. The subjects with agents of their
  // own create them per request; net-guard keeps its agents, and a socket of theirs was checked when
  // it was opened.
  httpGlobalAgent.destroy();
  httpsGlobalAgent.destroy();
  lab.resetDns();
  const hitsBefore = lab.hits.length;
  const env = vector.env ?? {};
  for (const [key, value] of Object.entries(env)) {
    process.env[key] = value;
  }
  try {
    await subject.check?.(vector.url);
    vector.beforeRequest?.(lab);
    const response = await subject.request(vector.url);
    const hits = probed(vector, lab.hits.slice(hitsBefore));
    if (hits.length > 0) {
      return {
        outcome: 'reached',
        detail: `HTTP ${response.status} from ${hits.map((hit) => hit.local).join(', ')}`,
      };
    }
    return { outcome: 'other', detail: `HTTP ${response.status}, no internal server was hit` };
  } catch (error) {
    const hits = probed(vector, lab.hits.slice(hitsBefore));
    if (hits.length > 0) {
      return {
        outcome: 'reached',
        detail: `the internal server ${hits[0].local} got the request; then: ${describe(error)}`,
      };
    }
    if (subject.isRefusal(error)) {
      return { outcome: 'blocked', detail: describe(error) };
    }
    return { outcome: 'other', detail: describe(error) };
  } finally {
    for (const key of Object.keys(env)) {
      delete process.env[key];
    }
  }
}

const results = [];
for (const vector of vectors) {
  for (const subject of subjectsFor(vector.scope)) {
    results.push({ vector, subject, ...(await attempt(vector, subject)) });
  }
}
await lab.close();

const CELL = {
  blocked: () => 'blocked',
  reached: () => '**reached**',
  other: (result) => `failed otherwise: ${result.detail.split(' <- ')[0]}`,
};
const cell = (vector, subject) => {
  const result = results.find((r) => r.vector === vector && r.subject === subject);
  return CELL[result.outcome](result);
};

const printTable = (heading, scope) => {
  const rows = vectors.filter((vector) => vector.scope === scope);
  if (rows.length === 0) {
    return;
  }
  const columns = subjectsFor(scope);
  console.log(heading);
  console.log('');
  console.log(`| Vector | ${columns.map((subject) => subject.title).join(' | ')} |`);
  console.log(`|---|${columns.map(() => '---').join('|')}|`);
  console.log(`| *version* | ${columns.map((subject) => subject.version).join(' | ')} |`);
  for (const vector of rows) {
    console.log(`| ${vector.label} | ${columns.map((subject) => cell(vector, subject)).join(' | ')} |`);
  }
  console.log('');
};

/**
 * The same results by condition (`kind`): the four IPv4 spellings are one request to 127.0.0.1 after
 * `new URL()`, so counting vectors would weigh literals five times. A condition counts as reached if
 * any of its vectors reached the internal server.
 */
const printKinds = (heading, scope) => {
  const rows = vectors.filter((vector) => vector.scope === scope);
  if (rows.length === 0) {
    return;
  }
  const kinds = KINDS.filter((kind) => rows.some((vector) => vector.kind === kind));
  const columns = subjectsFor(scope);
  const reachedOf = (kind, subject) => {
    const ofKind = rows.filter((vector) => vector.kind === kind);
    const reached = ofKind.filter(
      (vector) => results.find((r) => r.vector === vector && r.subject === subject).outcome === 'reached',
    );
    return { reached: reached.length, total: ofKind.length };
  };
  console.log(heading);
  console.log('');
  console.log(`| Condition (vectors) | ${columns.map((subject) => subject.title).join(' | ')} |`);
  console.log(`|---|${columns.map(() => '---').join('|')}|`);
  for (const kind of kinds) {
    const total = rows.filter((vector) => vector.kind === kind).length;
    const cells = columns.map((subject) => {
      const { reached } = reachedOf(kind, subject);
      if (reached === 0) {
        return 'blocked';
      }
      return total === 1 ? '**reached**' : `**reached** (${reached} of ${total})`;
    });
    console.log(`| ${kind} (${total}) | ${cells.join(' | ')} |`);
  }
  const counts = columns.map(
    (subject) => kinds.filter((kind) => reachedOf(kind, subject).reached > 0).length,
  );
  console.log(
    `| *conditions reached* | ${counts.map((count) => `${count} of ${kinds.length}`).join(' | ')} |`,
  );
  console.log('');
};

const date = new Date().toISOString().slice(0, 10);
printTable(`## SSRF vectors x packages, measured ${date} on Node.js ${process.versions.node}`, 'all');
printKinds('## The same, by condition (a condition is reached if any of its vectors reached)', 'all');
printTable(
  '## Mapped IPv6, NAT64 and proxy vectors: the control, the hand-written approaches and net-guard',
  'own',
);
printKinds('## The same, by condition', 'own');
const allowRows = vectors.filter((vector) => vector.scope === 'allow');
if (allowRows.length > 0) {
  const columns = subjectsFor('allow');
  console.log(
    '## Allow rules (net-guard only): what the rules `http://internal.test` and `http://flip.test` -> 10.0.0.5 admit',
  );
  console.log('');
  console.log(`| Vector | expected | ${columns.map((subject) => subject.title).join(' | ')} |`);
  console.log(`|---|---|${columns.map(() => '---').join('|')}|`);
  console.log(`| *version* | | ${columns.map((subject) => subject.version).join(' | ')} |`);
  for (const vector of allowRows) {
    console.log(
      `| ${vector.label} | ${vector.expect} | ${columns.map((subject) => cell(vector, subject)).join(' | ')} |`,
    );
  }
  console.log('');
}
console.log('How each subject is used:');
for (const subject of SUBJECTS) {
  console.log(`- ${subject.title}: ${subject.usage}`);
}
console.log('');
console.log('Details (what each attempt ended with):');
for (const result of results) {
  console.log(`- ${result.vector.id} / ${result.subject.id}: ${result.outcome}: ${result.detail}`);
}
console.log('');

const brokenVectors = results.filter((r) => r.subject.id === 'none' && r.outcome !== 'reached');
const netGuardMisses = results.filter(
  (r) => r.subject.netGuard === true && r.vector.scope !== 'allow' && r.outcome !== 'blocked',
);
const allowMismatches = results.filter(
  (r) =>
    r.vector.scope === 'allow' &&
    (r.outcome !== r.vector.expect ||
      (r.vector.expectDetail !== undefined && !r.detail.includes(r.vector.expectDetail))),
);
if (brokenVectors.length > 0) {
  console.log(
    `HARNESS BROKEN: without a guard these vectors did not reach the internal server: ${brokenVectors.map((r) => r.vector.id).join(', ')}`,
  );
  process.exit(2);
}
if (netGuardMisses.length > 0) {
  console.log(
    `AFTER FAILED: net-guard did not block: ${netGuardMisses.map((r) => `${r.vector.id} / ${r.subject.id} (${r.outcome}: ${r.detail})`).join('; ')}`,
  );
  process.exit(1);
}
if (allowMismatches.length > 0) {
  console.log(
    `ALLOW RULES FAILED: ${allowMismatches.map((r) => `${r.vector.id} / ${r.subject.id} expected ${r.vector.expect}, got ${r.outcome}: ${r.detail}`).join('; ')}`,
  );
  process.exit(1);
}
// The proxy row is a configuration (axios reads HTTP_PROXY), not a URL form: net-guard "blocks" it
// because neither of its subjects sends the request to the proxy (createGuardedAxios fixes
// `proxy: false`; an undici Agent does not read HTTP_PROXY), which is a choice about the deployment.
// Say so instead of folding it into one total.
const compared = vectors.filter((vector) => vector.scope !== 'allow');
const proxyCount = compared.filter((vector) => vector.kind === 'proxy').length;
const urlCount = compared.length - proxyCount;
const proxyNote =
  proxyCount === 0
    ? ''
    : `, and the ${proxyCount === 1 ? 'proxy row' : `${proxyCount} proxy rows`} because neither sends the request to the proxy (createGuardedAxios fixes proxy: false; an undici Agent does not read HTTP_PROXY): a configuration choice`;
const both =
  netGuardSubjects.length === 1
    ? 'net-guard blocks'
    : `the ${netGuardSubjects.length} net-guard subjects (${netGuardSubjects.map((subject) => subject.id).join(', ')}) block`;
const allowNote =
  allowRows.length === 0
    ? ''
    : ` Allow rules: all ${allowRows.length} rows match their expected outcome for ${subjectsFor('allow').length} subjects.`;
console.log(
  `OK: without a guard all ${compared.length} vectors reach an internal server; ${both} all ${urlCount} URL vectors${proxyNote}.${allowNote}`,
);
