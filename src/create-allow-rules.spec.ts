import { createConnectionGuard } from './connection-guard';
import { createAllowRules } from './create-allow-rules';
import { createGuardedAgents } from './guarded-agent';
import { createGuardedLookup } from './guarded-lookup';
import { isBlockedIp } from './is-blocked-ip';
import { nonPublicHostReason } from './non-public-host-reason';
import { nonPublicResolvedReason } from './non-public-resolved-reason';
import { nonPublicUrlReason } from './non-public-url-reason';
import { createSafeFetch } from './safe-fetch';
import type { AllowRule } from './types/allow-rule.type';

/**
 * What `createAllowRules`, a guard and the safe fetch refuse at construction. Every message names
 * the offending rule by index and label: a rule set is configuration, and a typo in it must be loud.
 */
const build = (rules: unknown) => () => createAllowRules(rules as AllowRule[]);
const name = { origin: 'https://models.internal:8443', addresses: ['10.20.0.0/24'], label: 'models' };

describe('createAllowRules: what is valid', () => {
  it('a name rule and a literal rule; size, labels, frozen object and arrays', () => {
    const rules = createAllowRules([name, { origin: 'http://10.0.0.5:8080' }]);
    expect({
      size: rules.size,
      labels: rules.labels,
      frozen: [Object.isFrozen(rules), Object.isFrozen(rules.labels)],
    }).toEqual({ size: 2, labels: ['models', 'http://10.0.0.5:8080'], frozen: [true, true] });
  });

  it('match: the requested side only, the same canonical forms as the connection', () => {
    const rules = createAllowRules([name, { origin: 'http://[fd00::5]', label: 'v6' }]);
    expect(
      [
        'https://models.internal:8443/x?y',
        'https://MODELS.internal.:8443/',
        'wss://models.internal:8443/',
        'https://models.internal/',
        'http://models.internal:8443/',
        'http://[fd00:0::5]/',
        'http://[fd00::5]:80/',
        'http://[fd00::5]:8080/',
        'not a url',
      ].map((url) => rules.match(url)),
    ).toEqual(['models', 'models', 'models', null, null, 'v6', 'v6', null, null]);
  });

  it('#12 the default port is the same key: https://h and https://h:443', () => {
    const rules = createAllowRules([{ origin: 'https://h.internal', addresses: ['10.0.0.1'] }]);
    expect([rules.match('https://h.internal:443/'), rules.labels]).toEqual([
      'https://h.internal:443',
      ['https://h.internal:443'],
    ]);
  });

  it('accepted forms: case and a trailing dot in names, a path of /, exact metadata, public addresses', () => {
    expect(() =>
      createAllowRules([
        { origin: 'HTTPS://Models.Internal.:8443/', addresses: ['10.20.0.7'] },
        { origin: 'http://imds.internal', addresses: ['169.254.169.254/32'] },
        { origin: 'https://vendor.example:8443', addresses: ['93.184.216.34', '2606:2800:220:1::/64'] },
        { origin: 'http://169.254.169.254', label: 'imds-literal' },
      ]),
    ).not.toThrow();
  });
});

describe('createAllowRules: construction errors name the rule by index and label', () => {
  it.each([
    ['not an array', { origin: 'x' }, 'the rules must be an array'],
    [
      'an unknown key (typo)',
      [{ ...name, adresses: ['10.0.0.1'] }],
      'rule #0 ("models"): unknown key "adresses"',
    ],
    ['not a plain object', [new Date()], 'rule #0 is not a plain object'],
    [
      'a name without addresses',
      [{ origin: 'http://a.internal', label: 'a' }],
      'rule #0 ("a"): a name origin needs addresses',
    ],
    [
      'a name with empty addresses',
      [{ origin: 'http://a.internal', addresses: [], label: 'a' }],
      'rule #0 ("a"): a name origin needs addresses',
    ],
    [
      'a literal with addresses',
      [{ origin: 'http://10.0.0.5', addresses: ['10.0.0.5'], label: 'l' }],
      'rule #0 ("l"): a literal origin takes no addresses',
    ],
  ])('shape: %s', (_case, rules, message) => {
    expect(build(rules)).toThrow(message);
  });

  it.each([
    ['ftp:', 'ftp://a.internal', 'scheme ftp: is not http: or https:'],
    ['userinfo', 'http://u@a.internal', 'userinfo is not part of an origin'],
    ['a path', 'http://a.internal/x', 'a path, query or fragment'],
    ['a query', 'http://a.internal?x', 'a path, query or fragment'],
    ['a fragment', 'http://a.internal#x', 'a path, query or fragment'],
    ['a wildcard', 'http://*.a.internal', 'wildcards are not supported'],
    ['a non-canonical IPv4', 'http://0x7f.1', 'write the address literal canonically, as 127.0.0.1'],
    ['a decimal IPv4', 'http://2130706433', 'as 127.0.0.1'],
    ['a non-canonical IPv6', 'http://[FD00:0::5]', 'as [fd00::5]'],
    ['a zone', 'http://[fe80::1%25eth0]', 'zone'],
    ['a mapped literal', 'http://[::ffff:10.0.0.5]', 'write the IPv4'],
    ['a NAT64 literal', 'http://[64:ff9b::a00:5]', 'write the IPv4'],
    ['not a string', 42, 'origin 42 is not a string'],
  ])('origin: %s', (_case, origin, message) => {
    const rule = {
      origin,
      label: 'r',
      ...(String(origin).includes('.internal') ? { addresses: ['10.0.0.1'] } : {}),
    };
    expect(build([{ ...name, label: 'first' }, rule])).toThrow(`rule #1 ("r"): `);
    expect(build([rule])).toThrow(message);
  });

  it.each([
    ['/0', '0.0.0.0/0', 'prefix length 0'],
    ['IPv6 /0', '::/0', 'prefix length 0'],
    ['host bits', '10.20.0.5/24', 'did you mean 10.20.0.0/24 or 10.20.0.5/32?'],
    ['a range containing metadata', '169.254.0.0/16', 'contains the cloud metadata address 169.254.169.254'],
    [
      'an IPv6 range containing metadata',
      'fd00:ec2::/32',
      'contains the cloud metadata address fd00:ec2::254',
    ],
    ['unspecified', '0.0.0.0/8', 'contains 0.0.0.0/8'],
    ['multicast', '224.0.0.0/4', 'contains 224.0.0.0/4'],
    ['a range over broadcast', '240.0.0.0/4', 'contains 255.255.255.255/32'],
    ['IPv6 link-local', 'fe80::/10', 'contains fe80::/10'],
    ['IPv6 multicast', 'ff02::1', 'contains ff00::/8'],
    ['a mapped range', '::ffff:10.0.0.0/104', 'IPv6 form of IPv4'],
    ['a NAT64 address', '64:ff9b::a00:5', 'IPv6 form of IPv4'],
    ['a typo', '10.0.0.0/', 'is not an IP or a CIDR'],
    ['an octal octet', '010.0.0.1', 'is not an IP or a CIDR'],
    ['brackets', '[fd00::1]', 'without spaces, brackets or a zone'],
    ['not a string', 7, 'address 7 is not a string'],
  ])('addresses: %s', (_case, address, message) => {
    expect(build([{ origin: 'http://a.internal', addresses: [address], label: 'a' }])).toThrow(
      `rule #0 ("a"): `,
    );
    expect(build([{ origin: 'http://a.internal', addresses: [address], label: 'a' }])).toThrow(message);
  });

  it('exact metadata /32 is accepted where the range containing it is not', () => {
    expect(build([{ origin: 'http://a.internal', addresses: ['169.254.169.254/32'] }])).not.toThrow();
    expect(build([{ origin: 'http://a.internal', addresses: ['169.254.169.0/24'] }])).toThrow('metadata');
  });

  it.each([
    [
      'a duplicate origin',
      [
        { origin: 'https://h.internal', addresses: ['10.0.0.1'], label: 'a' },
        { origin: 'https://h.internal:443', addresses: ['10.0.0.2'], label: 'b' },
      ],
      'rule #1 ("b"): the origin https://h.internal:443 is already named by rule #0 ("a"): merge their addresses',
    ],
    [
      'a duplicate label',
      [
        { origin: 'http://a.internal', addresses: ['10.0.0.1'], label: 'x' },
        { origin: 'http://b.internal', addresses: ['10.0.0.2'], label: 'x' },
      ],
      'rule #1 ("x"): the label "x" is already used',
    ],
    [
      'an empty label',
      [{ origin: 'http://a.internal', addresses: ['10.0.0.1'], label: '' }],
      'non-empty string',
    ],
    [
      'a long label',
      [{ origin: 'http://a.internal', addresses: ['10.0.0.1'], label: 'x'.repeat(65) }],
      'longer than 64',
    ],
    [
      'a control character',
      [{ origin: 'http://a.internal', addresses: ['10.0.0.1'], label: 'a\nb' }],
      'control characters',
    ],
  ])('duplicates and labels: %s', (_case, rules, message) => {
    expect(build(rules)).toThrow(message);
  });
});

describe('guards refuse rules they cannot honour', () => {
  const rules = () =>
    createAllowRules([{ origin: 'http://a.internal', addresses: ['10.20.0.7'], label: 'a' }]);

  it('a rule overlapping extraBlockedSubnets', () => {
    expect(() => createGuardedAgents({ allow: rules(), extraBlockedSubnets: ['10.20.0.0/16'] })).toThrow(
      'allow rule #0 ("a"): 10.20.0.7/32 overlaps the extraBlockedSubnets entry "10.20.0.0/16" (10.20.0.0/16)',
    );
  });

  it('a rule name inside extraBlockedNameSuffixes', () => {
    expect(() => createGuardedAgents({ allow: rules(), extraBlockedNameSuffixes: ['internal'] })).toThrow(
      'allow rule #0 ("a") names a.internal, which the extraBlockedNameSuffixes entry "internal" forbids (.internal)',
    );
  });

  it('a rule address inside an extra NAT64 prefix', () => {
    const v6 = createAllowRules([
      { origin: 'http://a.internal', addresses: ['2a00:1450:64::/120'], label: 'a' },
    ]);
    expect(() => createGuardedAgents({ allow: v6, extraNat64Prefixes: ['2a00:1450:64::/96'] })).toThrow(
      'lies in the NAT64 prefix',
    );
  });

  it('allow on a bare lookup: it has no scheme or port', () => {
    expect(() => createGuardedLookup({ allow: rules() } as never)).toThrow(
      'createGuardedLookup: allow is not an option here; allow rules need the scheme and port',
    );
  });

  it('a raw array or a foreign object as allow', () => {
    expect(() => createGuardedAgents({ allow: [{ origin: 'http://a.internal' }] as never })).toThrow(
      'allow must be the object createAllowRules() returns, got an array',
    );
    expect(() => createGuardedAgents({ allow: { size: 0, labels: [], match: () => null } })).toThrow(
      'allow is not an object from createAllowRules()',
    );
  });

  it("another copy's object is validated again: a tampered source is refused", () => {
    const forged = Object.defineProperty({}, Symbol.for('@hoshinotatsuya/net-guard/allow-rules'), {
      value: [{ origin: 'http://a.internal', addresses: ['0.0.0.0/0'] }],
    });
    expect(() => createConnectionGuard({ allow: forged as never }, 'agent', 'test')).toThrow(
      'prefix length 0',
    );
  });
});

describe('createAllowRules: a rule is exact text that reads as what it admits', () => {
  it.each([
    ['0.0.0.0, which the OS connects to loopback', 'http://0.0.0.0:8080', 'contains 0.0.0.0/8'],
    ['another address of 0.0.0.0/8', 'http://0.0.0.1', 'contains 0.0.0.0/8'],
    ['[::], which the OS connects to loopback', 'http://[::]:8080', 'contains ::/128'],
    ['broadcast', 'http://255.255.255.255', 'contains 255.255.255.255/32'],
    ['IPv4 multicast', 'http://224.0.0.1', 'contains 224.0.0.0/4'],
    ['IPv6 multicast', 'http://[ff02::1]', 'contains ff00::/8'],
    ['IPv6 link-local without a zone', 'http://[fe80::1]', 'contains fe80::/10'],
    ['6to4', 'http://[2002:a00:5::]', 'overlaps 2002::/16 (6to4)'],
    ['local-use NAT64', 'http://[64:ff9b:1::a00:5]', 'overlaps 64:ff9b:1::/48'],
    ['IPv4-compatible', 'http://[::a00:5]', 'overlaps ::/96'],
    ['a trailing space', 'http://a.internal ', 'whitespace and control characters'],
    ['a trailing newline', 'http://a.internal\n', 'whitespace and control characters'],
    ['a leading space', ' http://a.internal', 'whitespace and control characters'],
    ['percent-encoding', 'http://a.internal%2e', 'percent-encoding is not written in a rule'],
    ['a zero-width character', 'http://a\u200b.internal', 'whitespace and control characters'],
    ['dots only', 'http://.', 'the host does not parse'],
    ['two dots only', 'http://..', 'the host does not parse'],
    ['two trailing dots', 'http://a.internal..', 'write the host as a.internal'],
    ['a full-width letter', 'http://ｍodels.internal', 'write the host as models.internal'],
    ['a port with a leading zero', 'http://a.internal:080', 'write the port without leading zeros, as 80'],
  ])('origin: %s', (_case, origin, message) => {
    const rule = { origin, label: 'r', ...(origin.includes('.internal') ? { addresses: ['10.0.0.1'] } : {}) };
    expect(build([rule])).toThrow(`rule #0 ("r"): `);
    expect(build([rule])).toThrow(message);
  });

  it('accepted: IPv6 loopback as a literal and as an address, a Unicode name, one trailing dot', () => {
    const rules = createAllowRules([
      { origin: 'http://[::1]:8080', label: 'v6-loopback' },
      { origin: 'http://bücher.internal', addresses: ['::1', '127.0.0.1'], label: 'idn' },
      { origin: 'http://dot.internal.', addresses: ['10.0.0.1'], label: 'dot' },
    ]);
    expect([
      rules.match('http://[::1]:8080/'),
      rules.match('http://xn--bcher-kva.internal/'),
      rules.match('http://dot.internal/'),
    ]).toEqual(['v6-loopback', 'idn', 'dot']);
  });

  it.each([
    ['local-use NAT64', '64:ff9b:1::/48', 'overlaps 64:ff9b:1::/48'],
    ['metadata inside local-use NAT64', '64:ff9b:1::a9fe:a9fe', 'overlaps 64:ff9b:1::/48'],
    ['6to4', '2002::/16', 'overlaps 2002::/16 (6to4)'],
    ['a range containing Teredo', '2001::/16', 'overlaps 2001::/32 (Teredo)'],
    ['a Teredo address', '2001:0:4136:e378::1', 'overlaps 2001::/32 (Teredo)'],
    ['IPv4-translated', '::ffff:0:a00:5', 'overlaps ::ffff:0:0:0/96'],
    ['IPv4-compatible', '::a00:5', 'overlaps ::/96'],
    ['a range over all of them', '2000::/3', 'IPv6 form of IPv4'],
    ['loopback spelled as IPv4-compatible', '::0.0.0.1', 'write the address canonically, as ::1'],
    ['upper-case is fine, zeros are not', 'FD00:0::5', 'write the address canonically, as fd00::5'],
    ['a prefix with a leading zero', '10.0.0.1/032', 'write the prefix length without leading zeros, as /32'],
  ])('addresses: %s', (_case, address, message) => {
    expect(build([{ origin: 'http://a.internal', addresses: [address], label: 'a' }])).toThrow(message);
  });

  it('labels refuse bidi overrides and zero-width characters, not only control characters', () => {
    for (const label of ['a‮b', 'a‍b', 'a b']) {
      expect(build([{ origin: 'http://a.internal', addresses: ['10.0.0.1'], label }])).toThrow(
        'invisible formatting',
      );
    }
  });

  it('a getter is refused: on a rule field and on an address', () => {
    const getterOrigin = Object.defineProperty({ addresses: ['10.0.0.1'] }, 'origin', {
      get: () => 'http://a.internal',
      enumerable: true,
    });
    const addresses = ['10.0.0.1'];
    Object.defineProperty(addresses, 0, { get: () => '10.0.0.1', enumerable: true });
    expect(build([getterOrigin])).toThrow('"origin" is a getter or setter; a rule is plain data');
    expect(build([{ origin: 'http://a.internal', addresses }])).toThrow(
      'addresses[0] is a getter or setter; a rule is plain data',
    );
  });

  it('a proxy that answers differently on each read: the compiled rule and the stored source agree', () => {
    let reads = 0;
    const answers = ['http://models.internal:8080', 'http://evil.internal:8080'];
    const rule = new Proxy(
      { origin: '', addresses: ['10.0.0.1'] },
      {
        getOwnPropertyDescriptor(target, key) {
          const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
          return key === 'origin' && descriptor !== undefined
            ? { ...descriptor, value: answers[Math.min(reads++, 1)] }
            : descriptor;
        },
        get(target, key, receiver) {
          return key === 'origin' ? answers[Math.min(reads++, 1)] : Reflect.get(target, key, receiver);
        },
      },
    );
    const rules = createAllowRules([rule as AllowRule]);
    const source = (rules as unknown as Record<symbol, AllowRule[]>)[
      Symbol.for('@hoshinotatsuya/net-guard/allow-rules')
    ];
    // Another copy of the package recompiles the stored source: it must admit the same origins.
    const recompiled = createAllowRules(source as AllowRule[]);
    const hosts = ['http://models.internal:8080/', 'http://evil.internal:8080/'];
    expect({
      reads,
      compiled: hosts.map((url) => rules.match(url)),
      recompiled: hosts.map((url) => recompiled.match(url)),
    }).toEqual({
      reads: 1,
      compiled: ['http://models.internal:8080', null],
      recompiled: ['http://models.internal:8080', null],
    });
  });
});

describe('guards compare extraBlockedSubnets with a rule as the policy does', () => {
  const literal = () => createAllowRules([{ origin: 'http://10.0.0.5:8080', label: 'billing' }]);

  it.each([
    ['an IPv4-mapped subnet', '::ffff:10.0.0.0/120'],
    ['a NAT64 subnet', '64:ff9b::a00:0/120'],
    ['a subnet containing every mapped address', '::/64'],
  ])('%s that holds the rule IPv4 is an exception at creation', (_case, subnet) => {
    expect(() => createGuardedAgents({ allow: literal(), extraBlockedSubnets: [subnet] })).toThrow(
      `allow rule #0 ("billing"): 10.0.0.5/32 overlaps`,
    );
  });

  it('a mapped subnet of other IPv4 addresses is not a conflict', () => {
    expect(() =>
      createGuardedAgents({ allow: literal(), extraBlockedSubnets: ['::ffff:10.1.0.0/120'] }),
    ).not.toThrow();
  });
});

describe('check-only functions refuse allow rules instead of ignoring them', () => {
  const allow = () => createAllowRules([{ origin: 'http://10.0.0.5:8080', label: 'billing' }]);

  it.each([
    ['nonPublicUrlReason', () => nonPublicUrlReason('http://10.0.0.5:8080/', { allow: allow() } as never)],
    ['nonPublicHostReason', () => nonPublicHostReason('10.0.0.5', { allow: allow() } as never)],
    ['isBlockedIp', () => isBlockedIp('10.0.0.5', { allow: allow() } as never)],
    [
      'createSafeFetch',
      () =>
        createSafeFetch({
          dispatcher: {} as never,
          fetch: (async () => new Response('')) as never,
          allow: allow(),
        } as never),
    ],
  ])('%s', (where, call) => {
    expect(call).toThrow(`${where}: allow is not an option here`);
  });

  it('nonPublicResolvedReason', async () => {
    await expect(
      nonPublicResolvedReason('10.0.0.5', undefined, { onAllowedByRule: () => undefined } as never),
    ).rejects.toThrow('nonPublicResolvedReason: onAllowedByRule is not an option here');
  });
});
