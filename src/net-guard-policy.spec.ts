import { isBlockedIp } from './is-blocked-ip';
import { nonPublicHostReason } from './non-public-host-reason';
import { nonPublicResolvedReason } from './non-public-resolved-reason';
import type { HostLookup } from './types/host-lookup.type';

/**
 * Additional prohibitions come ON TOP of the built-in ones. Each case goes both ways:
 * with the setting the address is closed, without it the same address is open (otherwise the test is green on
 * an address closed by the built-in list).
 */
describe('extraBlockedSubnets', () => {
  const policy = { extraBlockedSubnets: ['93.184.216.0/24', '2a00:1450::/32', ' 203.0.114.7/32 '] };

  it('IPv4 and IPv6 from the extra subnets are closed; without the setting they are open', () => {
    const addresses = ['93.184.216.34', '93.184.216.255', '2a00:1450:4001:80b::200e', '203.0.114.7'];

    expect(addresses.filter((address) => !isBlockedIp(address, policy))).toEqual([]);
    expect(addresses.filter((address) => isBlockedIp(address))).toEqual([]);
  });

  it('subnet boundaries: the neighbouring addresses outside stay open', () => {
    expect(
      ['93.184.215.255', '93.184.217.0', '2a00:1451::1', '203.0.114.8'].filter((a) => isBlockedIp(a, policy)),
    ).toEqual([]);
  });

  it('the built-in list is not replaced: internal addresses are closed with the setting too', () => {
    expect(
      ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', 'fe80::1'].filter((a) => !isBlockedIp(a, policy)),
    ).toEqual([]);
  });

  it('an IPv4 subnet also applies to the embedded IPv4 (mapped, NAT64)', () => {
    expect(isBlockedIp('::ffff:93.184.216.34', policy)).toBe(true);
    expect(isBlockedIp('64:ff9b::5db8:d822', policy)).toBe(true);
    expect(isBlockedIp('::ffff:93.184.216.34')).toBe(false);
  });

  it('an IPv6 subnet from the settings also applies to a prefix with an embedded IPv4', () => {
    // The decision by the embedded IPv4 must not cancel an explicit prohibition of the whole prefix.
    expect(isBlockedIp('::ffff:8.8.8.8', { extraBlockedSubnets: ['::ffff:0:0/96'] })).toBe(true);
    expect(isBlockedIp('::ffff:8.8.8.8')).toBe(false);
  });

  it('the host and resolver checks see the same subnets', async () => {
    const lookup: HostLookup = async () => [{ address: '93.184.216.34' }];

    expect(nonPublicHostReason('93.184.216.34', policy)).toBe('address 93.184.216.34 is not public');
    expect(nonPublicHostReason('93.184.216.34')).toBeNull();
    await expect(nonPublicResolvedReason('public.example', lookup, policy)).resolves.toContain(
      '93.184.216.34',
    );
    await expect(nonPublicResolvedReason('public.example', lookup)).resolves.toBeNull();
  });

  it.each([['10.0.0.0'], ['10.0.0.0/33'], ['/8'], ['2a00::/129'], ['example.com/8'], ['fe80::1%eth0/64']])(
    'typo "%s" is an exception, not a silently skipped prohibition',
    (subnet) => {
      expect(() => isBlockedIp('8.8.8.8', { extraBlockedSubnets: [subnet] })).toThrow('Invalid subnet');
    },
  );

  it.each([
    ['10.0.0.0/8/extra'],
    ['2a00::/32/64'],
    // `Number('')` = 0: this used to be read as `/0`, that is "forbid everything".
    ['10.0.0.0/'],
    ['10.0.0.0/0x8'],
    ['10.0.0.0/8e0'],
    ['10.0.0.0/8x'],
  ])('garbage in the prefix "%s" is an exception (the extra part used to be cut off silently)', (subnet) => {
    expect(() => isBlockedIp('8.8.8.8', { extraBlockedSubnets: [subnet] })).toThrow('Invalid subnet');
  });

  it('form control: the same prefix without garbage is accepted and applies', () => {
    expect(isBlockedIp('10.200.0.1', { extraBlockedSubnets: ['10.0.0.0/8'] })).toBe(true);
    expect(isBlockedIp('2a00::1', { extraBlockedSubnets: ['2a00::/32'] })).toBe(true);
    expect(isBlockedIp('2a00::1')).toBe(false);
  });
});

describe('extraBlockedNameSuffixes', () => {
  const policy = { extraBlockedNameSuffixes: ['.Corp.Example.', 'bücher.example'] };

  it('a name in the zone and the zone itself are closed; without the setting they are open', () => {
    const names = ['corp.example', 'svc.corp.example', 'A.B.CORP.EXAMPLE.', 'laden.bücher.example'];

    expect(
      names.map((name) => nonPublicHostReason(name, policy)).filter((reason) => reason === null),
    ).toEqual([]);
    expect(names.filter((name) => nonPublicHostReason(name) !== null)).toEqual([]);
  });

  it('the reason names the zone from the setting', () => {
    expect(nonPublicHostReason('svc.corp.example', policy)).toBe(
      'name "svc.corp.example" in zone .corp.example is forbidden by the extraBlockedNameSuffixes setting',
    );
  });

  it('the match is by label boundary, not by substring', () => {
    expect(nonPublicHostReason('mycorp.example', policy)).toBeNull();
    expect(nonPublicHostReason('corp.example.com', policy)).toBeNull();
  });

  it('the built-in zones stay closed', () => {
    expect(nonPublicHostReason('dc01.corp', policy)).toContain('.corp');
  });

  it('the name form with a zone from the settings is checked BEFORE DNS', async () => {
    const lookup = jest.fn<ReturnType<HostLookup>, Parameters<HostLookup>>();

    await expect(nonPublicResolvedReason('svc.corp.example', lookup, policy)).resolves.toContain(
      '.corp.example',
    );
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([[''], ['.'], ['*.corp'], ['corp example'], ['a..b']])('typo "%s" is an exception', (suffix) => {
    expect(() => nonPublicHostReason('a.example', { extraBlockedNameSuffixes: [suffix] })).toThrow(
      'Invalid name zone',
    );
  });
});
