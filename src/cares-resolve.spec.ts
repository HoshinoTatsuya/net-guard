import { Resolver } from 'node:dns';

import { caresResolve } from './cares-resolve';

/**
 * A synchronous exception from the second query (AAAA) after the first one (A) was sent: the
 * resolver is cancelled, so the A query does not keep running for nobody, and its late answer is
 * not delivered. Node's own `resolve6` does not throw for a name `resolve4` accepted, so the
 * failure is injected.
 */
describe('caresResolve: a synchronous failure of one family cancels the other', () => {
  it('resolve6 throws after resolve4 was sent: cancel() is called, the late A answer is ignored', () => {
    let lateAnswer: ((error: NodeJS.ErrnoException | null, list: string[]) => void) | undefined;
    jest.spyOn(Resolver.prototype, 'resolve4').mockImplementation(((
      _hostname: string,
      callback: (error: NodeJS.ErrnoException | null, list: string[]) => void,
    ) => {
      lateAnswer = callback;
    }) as never);
    jest.spyOn(Resolver.prototype, 'resolve6').mockImplementation(() => {
      throw Object.assign(new Error('injected'), { code: 'EINJECTED' });
    });
    const cancel = jest.spyOn(Resolver.prototype, 'cancel');
    const callback = jest.fn();

    expect(() => caresResolve('example.com', { all: true }, callback)).toThrow('injected');
    expect(cancel).toHaveBeenCalledTimes(1);
    lateAnswer?.(null, ['93.184.216.34']);
    expect(callback).not.toHaveBeenCalled();
  });
});
