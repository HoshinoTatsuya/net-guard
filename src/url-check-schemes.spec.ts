import { compileUrlCheck } from './compile-url-check';
import { createAllowRules } from './create-allow-rules';
import { nonPublicUrlReason } from './non-public-url-reason';

/**
 * The scheme's default port comes from one table for the URL check and for `AllowRules.match`
 * (`ws:` is 80, `wss:` is 443), and a URL with credentials (`user:pass@`) is refused by the URL
 * check, as allow rules refuse them in an origin.
 */
describe('URL check: default ports of every scheme it allows', () => {
  const ws = { allowedSchemes: ['ws:', 'wss:'] };

  it.each([
    ['ws://example.com/socket', null],
    ['wss://example.com/socket', null],
    ['ws://example.com:80/', null],
    ['wss://example.com:443/', null],
  ])('%s with allowedSchemes ws/wss and the default ports: %p', (url, expected) => {
    expect(nonPublicUrlReason(url, ws)).toBe(expected);
  });

  it.each(['ws://example.com:6379/', 'wss://example.com:8443/'])(
    '%s: an explicit port outside the list is refused',
    (url) => {
      expect(nonPublicUrlReason(url, ws)).toContain('is outside the allowed ones (80, 443)');
    },
  );

  it('a scheme without a default port is still refused by the default ports, with the reason', () => {
    expect(nonPublicUrlReason('ftp://example.com/', { allowedSchemes: ['ftp:'] })).toContain(
      '(of the scheme)',
    );
  });

  it('match() and the URL check agree on the default port of wss', () => {
    const allow = createAllowRules([
      { origin: 'https://models.internal', addresses: ['10.20.0.0/24'], label: 'models' },
    ]);
    expect(allow.match('wss://models.internal/')).toBe('models');
    expect(allow.match('wss://models.internal:443/')).toBe('models');
    expect(allow.match('wss://models.internal:80/')).toBeNull();
  });
});

describe('URL check: credentials in the URL', () => {
  it.each([
    'https://user:pass@example.com/',
    'https://user@example.com/',
    'https://:pass@example.com/',
    'https://example.com@127.0.0.1/',
  ])('%s is refused (stage userinfo)', (url) => {
    const verdict = compileUrlCheck()(url);
    expect(verdict?.stage).toBe('userinfo');
    expect(nonPublicUrlReason(url)).toContain('credentials');
  });

  it('the URL check refuses credentials before the allow rules; match() still names the rule by origin', () => {
    const allow = createAllowRules([
      { origin: 'https://models.internal', addresses: ['10.20.0.0/24'], label: 'models' },
    ]);
    expect(allow.match('https://u:p@models.internal/')).toBe('models');
    expect(compileUrlCheck()('https://u:p@models.internal/')?.stage).toBe('userinfo');
  });

  it('a URL without credentials is unaffected', () => {
    expect(nonPublicUrlReason('https://example.com/a@b')).toBeNull();
  });
});
