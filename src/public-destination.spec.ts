import { isBlockedIp, nonPublicHostReason } from './index';

/**
 * The corpus is built from forms that actually reach the target: a libcurl 8.17.0 measurement
 * against a local canary delivered the request for `localhost`, `2130706433`, `0x7f.1`,
 * `0177.0.0.1` and `[::ffff:127.0.0.1]`. Next to them are public addresses at the very edges
 * of the forbidden ranges: a check that closes too much takes away client targets.
 */
const NON_PUBLIC_HOSTS = [
  '127.0.0.1',
  '127.1',
  '2130706433',
  '0x7f.1',
  '0177.0.0.1',
  '127.0.0.1.',
  '0.0.0.0',
  '10.0.0.1',
  '10.42.0.47',
  '172.16.0.1',
  '172.31.255.255',
  '192.168.1.1',
  '169.254.169.254',
  '100.64.0.1',
  '100.127.255.255',
  '198.18.0.1',
  '192.0.2.1',
  '224.0.0.1',
  '255.255.255.255',
  '::1',
  '[::1]',
  '::',
  '::ffff:127.0.0.1',
  '[::ffff:7f00:1]',
  '::ffff:10.0.0.1',
  '64:ff9b::a00:1',
  '::127.0.0.1',
  'fe80::1',
  'fe80::1%eth0',
  'fc00::1',
  'fd12:3456::1',
  'ff02::1',
  '2001:db8::1',
  '2002:7f00:1::1',
  // Added in 0.1.1: the package did not have these ranges.
  '3fff::1',
  '3fff:fff::1',
  '5f00::1',
  'localhost',
  'LOCALHOST',
  'localhost.',
  'foo.localhost',
  'printer.local',
  'metadata.google.internal',
  'router.home.arpa',
  'nas.lan',
  'dc01.corp',
  'gitlab.home',
  'intranet',
  'a@127.0.0.1',
  'example.com/x',
  'exa mple.com',
  'example.com:8080',
  '',
  '   ',
];

const PUBLIC_HOSTS = [
  'example.com',
  'EXAMPLE.com.',
  'xn--mxaaaheg2az3al.xn--qxam',
  'my_host.example.com',
  'localhost.example.com',
  'a.example',
  'example.ru',
  'lan.example.com',
  '8.8.8.8',
  '1.1.1.1',
  '9.255.255.255',
  '11.0.0.0',
  '100.63.255.255',
  '100.128.0.0',
  '172.15.255.255',
  '172.32.0.0',
  '192.167.255.255',
  '192.169.0.1',
  '169.253.255.255',
  '169.255.0.1',
  '223.255.255.255',
  '2a00:1450:4001:80b::200e',
  '[2606:4700:4700::1111]',
  '2001:4860:4860::8888',
  // The 3fff::/20 edge: the next address is ordinary global unicast.
  '3fff:1000::1',
  '::ffff:8.8.8.8',
  '64:ff9b::808:808',
];

describe('nonPublicHostReason', () => {
  it('every internal host form gets a rejection reason', () => {
    expect(NON_PUBLIC_HOSTS.filter((host) => nonPublicHostReason(host) === null)).toEqual([]);
  });

  it('public hosts pass, including those at the very edges of the ranges', () => {
    expect(
      PUBLIC_HOSTS.map((host) => [host, nonPublicHostReason(host)]).filter(([, reason]) => reason !== null),
    ).toEqual([]);
  });

  it('the reason names what exactly is wrong', () => {
    expect(nonPublicHostReason('2130706433')).toBe('address 127.0.0.1 is not public');
    expect(nonPublicHostReason('intranet')).toBe('name "intranet" without a dot does not resolve publicly');
    expect(nonPublicHostReason('printer.local')).toBe(
      'name "printer.local" in zone .local does not resolve publicly',
    );
  });
});

describe('isBlockedIp (address of the established connection)', () => {
  it('rejects internal addresses in the forms libcurl gives them', () => {
    const blocked = ['127.0.0.1', '10.42.0.47', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fe80::1'];

    expect(blocked.filter((ip) => !isBlockedIp(ip))).toEqual([]);
  });

  it('lets public addresses through', () => {
    const allowed = ['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8'];

    expect(allowed.filter((ip) => isBlockedIp(ip))).toEqual([]);
  });

  it('what does not parse as an address is a rejection, not a pass', () => {
    expect(['', 'garbage', '1.2.3', '1::2::3', '::ffff:999.0.0.1'].filter((ip) => !isBlockedIp(ip))).toEqual(
      [],
    );
  });

  it('an octet with a leading zero (octal form for libcurl) is a rejection, not "public"', () => {
    // libcurl reads 012.0.0.1 as 10.0.0.1; the previous parser read it as 12.0.0.1.
    expect(
      ['012.0.0.1', '0177.0.0.1', '8.8.8.08', '::ffff:012.0.0.1'].filter((ip) => !isBlockedIp(ip)),
    ).toEqual([]);
    // Control: a zero by itself is an ordinary octet.
    expect(isBlockedIp('8.8.0.8')).toBe(false);
  });
});
