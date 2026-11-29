import { CLOUD_METADATA_ENDPOINTS } from './constants/cloud-metadata-endpoints.constant';
import { isBlockedIp } from './is-blocked-ip';
import { nonPublicHostReason } from './non-public-host-reason';

/** The metadata service catalog is a subset of the built-in policy: every name and every address is closed. */
describe('cloud metadata service catalog', () => {
  const names = CLOUD_METADATA_ENDPOINTS.flatMap(({ names }) => [...names]);
  const addresses = CLOUD_METADATA_ENDPOINTS.flatMap(({ ipv4, ipv6 }) => [...ipv4, ...ipv6]);

  it('the sample did not degenerate: clouds, names, IPv4 and IPv6', () => {
    expect({
      providers: CLOUD_METADATA_ENDPOINTS.length >= 9,
      names: names.length >= 5,
      ipv6: CLOUD_METADATA_ENDPOINTS.flatMap(({ ipv6 }) => [...ipv6]).length >= 3,
    }).toEqual({ providers: true, names: true, ipv6: true });
  });

  it.each(names)('name %s is rejected by form, before DNS', (name) => {
    expect(nonPublicHostReason(name)).not.toBeNull();
  });

  it.each(addresses)('address %s is not public', (address) => {
    expect([
      isBlockedIp(address),
      nonPublicHostReason(address.includes(':') ? `[${address}]` : address),
    ]).toEqual([true, expect.stringContaining('is not public')]);
  });

  it('the public range next to WireServer stays public (exactly /32 is closed)', () => {
    expect([isBlockedIp('168.63.129.15'), isBlockedIp('168.63.129.17')]).toEqual([false, false]);
  });
});
