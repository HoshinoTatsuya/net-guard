import { isBlockedIp } from './is-blocked-ip';
import { nonPublicHostReason } from './non-public-host-reason';
import { nonPublicResolvedReason } from './non-public-resolved-reason';
import type { HostLookup } from './types/host-lookup.type';

describe('IPv6 zone (fe80::1%eth0)', () => {
  it.each([
    ['fe80::1%eth0', 'address [fe80::1%eth0] is not public'],
    ['FE80::1%en0', 'address [fe80::1%en0] is not public'],
    ['fe80::1%12', 'address [fe80::1%12] is not public'],
    // RFC 6874: inside URL brackets the `%` before a zone is encoded as `%25`.
    ['[fe80::1%25eth0]', 'address [fe80::1%eth0] is not public'],
    ['[fe80::1%eth0]', 'address [fe80::1%eth0] is not public'],
    ['ff02::1%eth0', 'address [ff02::1%eth0] is not public'],
  ])('"%s": the zone is stripped, the address is classified: %s', (host, reason) => {
    expect(nonPublicHostReason(host)).toBe(reason);
  });

  it('a zone on a global address is rejected with its own reason (a non-standard form)', () => {
    expect(nonPublicHostReason('2606:4700::1111%eth0')).toBe(
      'address [2606:4700::1111%eth0]: zone "eth0" on a global address is a non-standard form, treated as non-public',
    );
    // Control: without the zone the same address is public.
    expect(nonPublicHostReason('2606:4700::1111')).toBeNull();
  });

  it.each([['fe80::1%'], ['[fe80::1%25]'], ['fe80::zz%eth0'], ['fe80::1%eth0%1']])(
    '"%s": an unparseable zone or address: rejection "does not parse"',
    (host) => {
      expect(nonPublicHostReason(host)).toBe(`host "${host}" does not parse`);
    },
  );

  it('isBlockedIp: an address with a zone is always rejected, including a global one', () => {
    expect(
      ['fe80::1%eth0', '[fe80::1%25eth0]', '2606:4700::1111%eth0'].filter((ip) => !isBlockedIp(ip)),
    ).toEqual([]);
  });
});

describe('host with a port', () => {
  it.each([
    ['example.com:8080', null],
    ['EXAMPLE.com.:443', null],
    ['8.8.8.8:53', null],
    ['[2606:4700::1111]:443', null],
    ['127.0.0.1:80', 'address 127.0.0.1 is not public'],
    ['0x7f.1:80', 'address 127.0.0.1 is not public'],
    ['[::1]:443', 'address [::1] is not public'],
    ['[::ffff:127.0.0.1]:8080', 'address [::ffff:7f00:1] is not public'],
    ['localhost:3000', 'name "localhost" without a dot does not resolve publicly'],
    ['npm.corp:4873', 'name "npm.corp" in zone .corp does not resolve publicly'],
  ])('allowPort: "%s": the port is stripped -> %s', (host, reason) => {
    expect(nonPublicHostReason(host, { allowPort: true })).toBe(reason);
  });

  it('a bare IPv6 carries no port: "::1:443" is an address, not ::1 and a port', () => {
    expect(nonPublicHostReason('::1:443', { allowPort: true })).toBe('address [::1:443] is not public');
    expect(nonPublicHostReason('2606:4700::1111:443', { allowPort: true })).toBeNull();
  });

  it.each([
    ['example.com:0'],
    ['example.com:65536'],
    ['example.com:'],
    ['example.com:http'],
    [':80'],
    ['[::1]:'],
    ['[::1]x'],
    ['[::1'],
  ])('"%s": an unparseable port or brackets: rejection', (host) => {
    expect(nonPublicHostReason(host, { allowPort: true })).toBe(`host "${host}" does not parse`);
  });

  it('without allowPort a port on a name and IPv4 is rejected with a reason (a rejection as before)', () => {
    expect(nonPublicHostReason('example.com:8080')).toBe(
      'host "example.com:8080" has port 8080: a host without a port is expected (the allowPort option strips the port)',
    );
    expect(nonPublicHostReason('8.8.8.8:53')).toContain('has port 53');
  });

  it('without allowPort `[IPv6]:port` is parsed, as before', () => {
    expect(nonPublicHostReason('[2606:4700::1111]:443')).toBeNull();
    expect(nonPublicHostReason('[::1]:443')).toBe('address [::1] is not public');
  });

  it('allowPort: false forbids the port for `[IPv6]:port` too (the port prohibition is not bypassed with brackets)', () => {
    expect(nonPublicHostReason('[2606:4700::1111]:443', { allowPort: false })).toBe(
      'host "[2606:4700::1111]:443" has port 443: a host without a port is expected (the allowPort option strips the port)',
    );
    expect(nonPublicHostReason('example.com:8080', { allowPort: false })).toContain('has port 8080');
    // Control: without a port the same address in brackets is public even with allowPort: false.
    expect(nonPublicHostReason('[2606:4700::1111]', { allowPort: false })).toBeNull();
  });

  it('allowPort: false also works in nonPublicResolvedReason (DNS is not asked)', async () => {
    const lookup = jest.fn<ReturnType<HostLookup>, Parameters<HostLookup>>();

    await expect(
      nonPublicResolvedReason('[2606:4700::1111]:443', lookup, { allowPort: false }),
    ).resolves.toContain('has port 443');
    await expect(nonPublicResolvedReason('[2606:4700::1111]:443', lookup)).resolves.toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });
});
