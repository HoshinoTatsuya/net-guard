import { compilePolicy } from './compile-policy';
import { createAllowRules } from './create-allow-rules';
import { createGuardedAgents } from './guarded-agent';
import { guardedAxiosConfig } from './guarded-axios-config';
import { nonPublicHostReason } from './non-public-host-reason';
import { nonPublicUrlReason } from './non-public-url-reason';

describe('policy settings that came around the types', () => {
  it.each([
    ['extraBlockedNameSuffixes', [42]],
    ['extraBlockedNameSuffixes', 'corp.example'],
    ['extraBlockedSubnets', [42]],
    ['extraBlockedSubnets', '10.0.0.0/8'],
    ['extraNat64Prefixes', [null]],
    ['extraNat64Prefixes', '64:ff9b:1::/96'],
  ])('%s = %p: an Error that names the setting, not a TypeError from inside', (key, value) => {
    let thrown: unknown;
    try {
      compilePolicy({ [key]: value } as never);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(TypeError);
    expect((thrown as Error).message).toContain(key);
  });
});

describe('Kubernetes service names: the .svc zone', () => {
  it.each(['billing.prod.svc', 'billing.prod.svc.', 'svc', 'a.b.c.svc'])('%s is refused by form', (host) => {
    expect(nonPublicHostReason(host)).not.toBeNull();
  });

  it('the reason names the zone', () => {
    expect(nonPublicHostReason('billing.prod.svc')).toContain('zone .svc');
    expect(nonPublicUrlReason('http://billing.prod.svc/')).toContain('zone .svc');
  });

  it('a name that only contains svc is not affected', () => {
    expect(nonPublicHostReason('svc.example.com')).toBeNull();
    expect(nonPublicHostReason('mysvc.example')).toBeNull();
  });
});

describe('an allow rule against the same client extraBlocked settings', () => {
  const rules = () =>
    createAllowRules([
      { origin: 'https://models.corp.example', addresses: ['10.20.0.0/24'], label: 'models' },
    ]);

  it('a zone collision names the rule, the entry as written and the precedence', () => {
    expect(() =>
      createGuardedAgents({ allow: rules(), extraBlockedNameSuffixes: ['.Corp.Example'] }),
    ).toThrow(
      /rule #0 \("models"\).*extraBlockedNameSuffixes entry "\.Corp\.Example".*built-in lists.*never/,
    );
  });

  it('a subnet collision names the entry as written', () => {
    expect(() => createGuardedAgents({ allow: rules(), extraBlockedSubnets: [' 10.20.0.0/16'] })).toThrow(
      /extraBlockedSubnets entry " 10\.20\.0\.0\/16".*built-in lists.*never/,
    );
  });
});

describe('createGuardedAgents: one guard for both agents', () => {
  it('the http and https agents share one guarded lookup (the policy is compiled once)', () => {
    const agents = createGuardedAgents();
    const lookup = (agent: object) => (agent as { options: { lookup?: unknown } }).options.lookup;
    expect(typeof lookup(agents.http)).toBe('function');
    expect(lookup(agents.http)).toBe(lookup(agents.https));
    const axios = guardedAxiosConfig();
    expect(lookup(axios.httpAgent)).toBe(lookup(axios.httpsAgent));
  });
});

describe('guardedAxiosConfig: HTTP/1 is pinned', () => {
  it('httpVersion is 1: axios 1.x with httpVersion 2 opens its own http2 session and the agents never see it', () => {
    expect((guardedAxiosConfig() as { httpVersion?: unknown }).httpVersion).toBe(1);
  });
});
