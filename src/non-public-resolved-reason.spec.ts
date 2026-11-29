import { nonPublicResolvedReason } from './non-public-resolved-reason';
import type { HostLookup } from './types/host-lookup.type';

const answers =
  (table: Record<string, readonly string[]>): HostLookup =>
  async (host) => {
    const addresses = table[host];
    if (addresses === undefined) {
      throw new Error(`getaddrinfo ENOTFOUND ${host}`);
    }
    return addresses.map((address) => ({ address }));
  };

describe('nonPublicResolvedReason', () => {
  const lookup = answers({
    'public.example': ['93.184.216.34'],
    'rebind.example': ['93.184.216.34', '10.0.0.5'],
    'mapped.example': ['::ffff:127.0.0.1'],
    'empty.example': [],
  });

  it('a name with public addresses passes', async () => {
    await expect(nonPublicResolvedReason('public.example', lookup)).resolves.toBeNull();
  });

  it('at least ONE internal address is a rejection (not "the first answer is public")', async () => {
    await expect(nonPublicResolvedReason('rebind.example', lookup)).resolves.toContain('10.0.0.5');
  });

  it('an embedded IPv4 in the resolver answer: the decision is made by it', async () => {
    await expect(nonPublicResolvedReason('mapped.example', lookup)).resolves.toContain('non-public');
  });

  it('a resolver failure is a rejection, not a pass', async () => {
    await expect(nonPublicResolvedReason('missing.example', lookup)).resolves.toContain('did not resolve');
  });

  it('an empty resolver answer is a rejection', async () => {
    await expect(nonPublicResolvedReason('empty.example', lookup)).resolves.toContain('to any address');
  });

  it('the name form is checked BEFORE DNS: the resolver is not called', async () => {
    const spy = jest.fn<ReturnType<HostLookup>, Parameters<HostLookup>>();
    await expect(nonPublicResolvedReason('npm.corp', spy)).resolves.toContain('.corp');
    expect(spy).not.toHaveBeenCalled();
  });

  it('a public address literal does not go to DNS', async () => {
    const spy = jest.fn<ReturnType<HostLookup>, Parameters<HostLookup>>();
    await expect(nonPublicResolvedReason('8.8.8.8', spy)).resolves.toBeNull();
    await expect(nonPublicResolvedReason('[2606:4700::1111]', spy)).resolves.toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('a bare IPv6 literal (without brackets) is classified instead of rejecting the promise', async () => {
    // Previously: `new URL('http://2606:4700::1111/')` threw, and the promise was rejected
    // with an exception instead of an answer: for the caller that is "an error", not "allowed/forbidden".
    const spy = jest.fn<ReturnType<HostLookup>, Parameters<HostLookup>>();
    await expect(nonPublicResolvedReason('2606:4700::1111', spy)).resolves.toBeNull();
    await expect(nonPublicResolvedReason('::1', spy)).resolves.toBe('address [::1] is not public');
    await expect(nonPublicResolvedReason('::ffff:10.0.0.1', spy)).resolves.toBe(
      'address [::ffff:a00:1] is not public',
    );
    await expect(nonPublicResolvedReason('fe80::1%eth0', spy)).resolves.toBe(
      'address [fe80::1%eth0] is not public',
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it('allowPort: the port is stripped in the resolver check too, the name without the port goes to DNS', async () => {
    await expect(
      nonPublicResolvedReason('public.example:8443', lookup, { allowPort: true }),
    ).resolves.toBeNull();
    await expect(
      nonPublicResolvedReason('rebind.example:8443', lookup, { allowPort: true }),
    ).resolves.toContain('10.0.0.5');
    await expect(nonPublicResolvedReason('public.example:8443', lookup)).resolves.toContain('has port');
  });
});
