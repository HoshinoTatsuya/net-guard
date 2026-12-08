import { GUARDED_DISPATCHER_BRAND } from '../constants/guarded-dispatcher-brand.constant';

/**
 * Specs that test the URL-check layer of the safe fetch on its own (a fetch fake, or an unguarded
 * Agent that sends every name to the loopback fixture) mark their dispatcher by hand: the safe fetch
 * refuses an unmarked one. Never outside tests: the mark says "the connector is the guard".
 */
export function markedAsGuarded<T extends object>(dispatcher: T): T {
  Object.defineProperty(dispatcher, GUARDED_DISPATCHER_BRAND, { value: true, enumerable: false });
  return dispatcher;
}
