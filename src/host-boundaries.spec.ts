import { deepFreeze } from './deep-freeze';
import { isBlockedIp } from './is-blocked-ip';
import { lookupTimeoutMs } from './lookup-timeout-ms';
import { nonPublicHostReason } from './non-public-host-reason';
import { splitHost } from './split-host';

/** Boundaries of host, subnet, timeout and freeze parsing, from the mutants that survived a full run. */
describe('parsing boundaries', () => {
  it.each([
    ['example.com:1', null],
    ['example.com:65535', null],
    ['example.com:0', 'does not parse'],
    ['example.com:65536', 'does not parse'],
    ['[2606:4700::1111]:65535', null],
    ['[2606:4700::1111]:0', 'does not parse'],
    [':80', 'does not parse'],
    ['example.com:', 'does not parse'],
    ['[2606:4700::1111', 'does not parse'],
    ['[::1', 'does not parse'],
  ])('allowPort: %s → %p', (host, expected) => {
    const reason = nonPublicHostReason(host, { allowPort: true });
    expect(reason === null ? null : expected !== null && reason.includes(expected) ? expected : reason).toBe(
      expected,
    );
  });

  it('splitHost: an empty name before the port and an unclosed bracket do not parse', () => {
    expect([splitHost(':80'), splitHost('[::1'), splitHost('example.com:80')?.host]).toEqual([
      null,
      null,
      'example.com',
    ]);
  });

  it.each([
    ['', 'empty host'],
    ['   ', 'empty host'],
    ['a b.example', 'invalid characters'],
    ['user@example.com', 'invalid characters'],
  ])('%p → %p', (host, expected) => {
    expect(nonPublicHostReason(host)).toContain(expected);
  });

  it('a global IPv6 with a zone is rejected (a non-standard form)', () => {
    expect([isBlockedIp('2606:4700::1111%eth0'), isBlockedIp('2606:4700::1111')]).toEqual([true, false]);
    expect(nonPublicHostReason('2606:4700::1111%eth0')).toContain('non-standard form');
  });

  it('subnet: prefix 0 is allowed (forbids the whole family), a prefix beyond the address length is an exception', () => {
    expect(isBlockedIp('8.8.8.8', { extraBlockedSubnets: ['0.0.0.0/0'] })).toBe(true);
    expect(isBlockedIp('2606:4700::1111', { extraBlockedSubnets: ['0.0.0.0/0'] })).toBe(false);
    expect(() => isBlockedIp('8.8.8.8', { extraBlockedSubnets: ['10.0.0.0/33'] })).toThrow('Invalid subnet');
    expect(() => isBlockedIp('8.8.8.8', { extraBlockedSubnets: ['::/129'] })).toThrow('Invalid subnet');
  });

  it('timer ceiling: 2147483647 is allowed, one more is an exception', () => {
    expect(lookupTimeoutMs(2_147_483_647)).toBe(2_147_483_647);
    expect(() => lookupTimeoutMs(2_147_483_648)).toThrow('lookupTimeoutMs');
  });

  it('deepFreeze: a cycle in a dictionary does not lead to infinite recursion, everything is frozen', () => {
    const node: { name: string; self?: unknown; list: unknown[] } = { name: 'a', list: [] };
    node.self = node;
    node.list.push(node, { back: node });
    deepFreeze(node);
    expect([Object.isFrozen(node), Object.isFrozen(node.list), Object.isFrozen(node.list[1])]).toEqual([
      true,
      true,
      true,
    ]);
  });
});
