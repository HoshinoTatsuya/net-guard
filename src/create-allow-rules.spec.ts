import { createConnectionGuard } from './connection-guard';
import { createAllowRules } from './create-allow-rules';
import { createGuardedAgents } from './guarded-agent';
import { createGuardedLookup } from './guarded-lookup';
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
        'not a url',
      ].map((url) => rules.match(url)),
    ).toEqual(['models', 'models', 'models', null, null, 'v6', 'v6', null]);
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
      'allow rule #0 ("a"): 10.20.0.7/32 overlaps 10.20.0.0/16 of extraBlockedSubnets',
    );
  });

  it('a rule name inside extraBlockedNameSuffixes', () => {
    expect(() => createGuardedAgents({ allow: rules(), extraBlockedNameSuffixes: ['internal'] })).toThrow(
      'allow rule #0 ("a") names a.internal, which extraBlockedNameSuffixes forbids',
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
      'createGuardedLookup: allow rules need the scheme and port',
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
