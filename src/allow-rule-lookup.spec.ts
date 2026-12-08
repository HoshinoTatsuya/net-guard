import type { LookupAddress } from 'node:dns';

import { BlockedDestinationError } from './blocked-destination.error';
import { createConnectionGuard } from './connection-guard';
import { createAllowRules } from './create-allow-rules';
import type { GuardedLookupFunction } from './guarded-lookup';
import type { AllowRule } from './types/allow-rule.type';
import type { ResolveAllAddresses } from './types/resolve-all-addresses.type';

/**
 * The lookup a rule binds, called directly: no socket, so cases about public answers send nothing
 * anywhere. The decision is the rule's addresses; there is no fallback to "public is fine".
 */
const answering =
  (addresses: string[]): ResolveAllAddresses =>
  (_hostname, _options, callback) => {
    setImmediate(() =>
      callback(
        null,
        addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
      ),
    );
  };

const admitted = (rule: AllowRule, resolve: ResolveAllAddresses, extra: object = {}) => {
  const guard = createConnectionGuard(
    { resolve, allow: createAllowRules([rule]), ...extra },
    'agent',
    'test',
  );
  const target = new URL(rule.origin);
  const admission = guard.admit(target.protocol, target.hostname, target.port, 80);
  if (admission.error !== null) {
    throw admission.error;
  }
  return admission.lookup;
};

const call = (lookup: GuardedLookupFunction, hostname: string) =>
  new Promise<string>((done) => {
    lookup(hostname, { all: true }, (error, addresses) => {
      if (error instanceof BlockedDestinationError) {
        done(`blocked ${error.stage} ${error.rule ?? '-'} ${error.address ?? '-'}`);
      } else if (error) {
        done(`error ${error.code}`);
      } else {
        done((addresses as LookupAddress[]).map((entry) => entry.address).join(','));
      }
    });
  });

describe('the lookup bound to an allow rule', () => {
  const rule: AllowRule = {
    origin: 'http://models.internal:8080',
    addresses: ['127.0.0.1'],
    label: 'models',
  };

  it('a PUBLIC answer outside the rule addresses is refused rule-address (no fallback to the policy)', async () => {
    await expect(call(admitted(rule, answering(['93.184.216.34'])), 'models.internal')).resolves.toBe(
      'blocked rule-address models 93.184.216.34',
    );
  });

  it('an answer inside the addresses is returned as is', async () => {
    await expect(call(admitted(rule, answering(['127.0.0.1'])), 'models.internal')).resolves.toBe(
      '127.0.0.1',
    );
  });

  it('a call with another hostname is refused: net must not swap the name', async () => {
    await expect(call(admitted(rule, answering(['127.0.0.1'])), 'evil.test')).resolves.toBe(
      'blocked host models -',
    );
  });

  it('the same name in another form is the same name', async () => {
    await expect(call(admitted(rule, answering(['127.0.0.1'])), 'MODELS.internal.')).resolves.toBe(
      '127.0.0.1',
    );
  });

  it('mapped and NAT64 answers are judged by the embedded IPv4, including extra NAT64 prefixes', async () => {
    const nsp = { extraNat64Prefixes: ['2a00:1450:64::/96'] };
    expect(
      await Promise.all([
        call(admitted(rule, answering(['::ffff:127.0.0.1'])), 'models.internal'),
        call(admitted(rule, answering(['64:ff9b::7f00:1'])), 'models.internal'),
        call(admitted(rule, answering(['2a00:1450:64::7f00:1']), nsp), 'models.internal'),
        call(admitted(rule, answering(['::ffff:10.0.0.1'])), 'models.internal'),
        call(admitted(rule, answering(['2a00:1450:64::7f00:1'])), 'models.internal'),
      ]),
    ).toEqual([
      '::ffff:127.0.0.1',
      '64:ff9b::7f00:1',
      '2a00:1450:64::7f00:1',
      'blocked rule-address models ::ffff:10.0.0.1',
      'blocked rule-address models 2a00:1450:64::7f00:1',
    ]);
  });

  it('an empty answer, a zone and garbage are refusals', async () => {
    expect(
      await Promise.all([
        call(admitted(rule, answering([])), 'models.internal'),
        call(admitted(rule, answering(['127.0.0.1%lo0'])), 'models.internal'),
        call(admitted(rule, answering(['not-an-address'])), 'models.internal'),
      ]),
    ).toEqual([
      'blocked empty-answer models -',
      'blocked rule-address models 127.0.0.1%lo0',
      'blocked rule-address models not-an-address',
    ]);
  });

  it('a literal rule answers its literal without asking DNS', async () => {
    let asked = 0;
    const counting: ResolveAllAddresses = (_h, _o, callback) => {
      asked++;
      callback(null, []);
    };
    const lookup = admitted({ origin: 'http://10.0.0.5:8080', label: 'lit' }, counting);
    await expect(call(lookup, '10.0.0.5')).resolves.toBe('10.0.0.5');
    expect(asked).toBe(0);
  });

  it('a near miss carries the rule in the refusal and the reason, never admits', () => {
    const guard = createConnectionGuard(
      { resolve: answering(['127.0.0.1']), allow: createAllowRules([rule]) },
      'agent',
      'test',
    );
    const admission = guard.admit('https:', 'models.internal', 8080, 443);
    expect(
      admission.error === null
        ? 'admitted'
        : [admission.error.stage, admission.error.rule, admission.error.reason],
    ).toEqual([
      'host',
      'models',
      'name "models.internal" in zone .internal does not resolve publicly; allow rule "models" names another scheme or port',
    ]);
  });

  it('the near miss also reaches a refusal by address of a public-form name', async () => {
    const guard = createConnectionGuard(
      {
        resolve: answering(['10.0.0.7']),
        allow: createAllowRules([
          { origin: 'http://api.example:8080', addresses: ['10.0.0.7'], label: 'api' },
        ]),
      },
      'agent',
      'test',
    );
    const admission = guard.admit('http:', 'api.example', 80, 80);
    if (admission.error !== null) {
      throw admission.error;
    }
    await expect(call(admission.lookup, 'api.example')).resolves.toBe('blocked address api 10.0.0.7');
  });
});
