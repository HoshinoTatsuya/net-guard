import { isBlockedIp } from './is-blocked-ip';
import { nonPublicHostReason } from './non-public-host-reason';

/**
 * A differential probe pinned down by a spec: alternative spellings of
 * internal addresses and names. Every form is a rejection BOTH raw AND after
 * WHATWG URL normalization (that is how the HTTP client will see it). A form that URL does not
 * accept is checked raw: "URL did not parse it" does not mean that libcurl or inet_aton
 * will not parse it.
 */
const FORMS: readonly string[] = [
  // loopback
  '127.0.0.1',
  '127.1',
  '0x7f.1',
  '0177.0.0.1',
  '2130706433',
  '0x7f000001',
  '127.0.0.1.',
  '１２７.０.０.１',
  '127。0。0。1',
  '[::1]',
  '[::ffff:127.0.0.1]',
  '[::ffff:7f00:1]',
  '[0:0:0:0:0:ffff:127.0.0.1]',
  '[::127.0.0.1]',
  '[64:ff9b::127.0.0.1]',
  '[2002:7f00:1::]',
  '[fe80::1%25eth0]',
  // metadata service
  '169.254.169.254',
  '0251.0376.0251.0376',
  '0xa9fea9fe',
  '2852039166',
  '[::ffff:a9fe:a9fe]',
  '[fd00:ec2::254]',
  // "this" host and shortened private ones
  '0.0.0.0',
  '0',
  '10.1',
  '192.168.1',
  // names
  'localhost',
  'LOCALHOST.',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'xn--localhost-',
  // CGNAT, benchmarking, unspecified
  '100.64.0.1',
  '198.18.0.1',
  '[::]',
  '[::ffff:0:0]',
];

/** The host as the HTTP client will understand it; null means URL did not accept the form. */
const viaUrl = (form: string): string | null => {
  try {
    return new URL(`http://${form}/`).hostname;
  } catch {
    return null;
  }
};

describe('alternative spellings of internal addresses are all rejected', () => {
  it('the sample did not degenerate: 37 forms, URL accepts most of them', () => {
    expect(FORMS.length).toBe(37);
    expect(FORMS.filter((form) => viaUrl(form) !== null).length).toBeGreaterThanOrEqual(30);
  });

  it.each(FORMS)('%s is rejected raw and after URL normalization', (form) => {
    const normalized = viaUrl(form);
    expect({
      raw: nonPublicHostReason(form) !== null,
      normalized: normalized === null ? 'URL did not accept' : nonPublicHostReason(normalized) !== null,
    }).toEqual({ raw: true, normalized: normalized === null ? 'URL did not accept' : true });
  });

  it('control: public forms of the same kinds pass (the probe tells public from internal)', () => {
    expect(
      ['8.8.8.8', '0x8.0x8.0x8.0x8', '134744072', '[2606:4700::1111]', '[::ffff:8.8.8.8]', 'example.com'].map(
        (form) => nonPublicHostReason(form),
      ),
    ).toEqual([null, null, null, null, null, null]);
  });

  it('an octet above 255 is not an address but a rejection: 300.8.8.8 is not read as 44.8.8.8', () => {
    expect(['300.8.8.8', '8.8.8.256', '1.2.3.999'].map((address) => isBlockedIp(address))).toEqual([
      true,
      true,
      true,
    ]);
    expect(isBlockedIp('8.8.8.255')).toBe(false);
  });
});
