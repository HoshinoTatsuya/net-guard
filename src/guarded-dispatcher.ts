import { ALLOW_RULES_BRAND } from './constants/allow-rules-brand.constant';
import { GUARDED_DISPATCHER_BRAND } from './constants/guarded-dispatcher-brand.constant';
import { createGuardedConnect } from './guarded-connect';
import type { GuardedDispatcherOptions } from './types/guarded-dispatcher-options.type';
import type { UndiciModule } from './types/undici-module.type';

/**
 * A ready guarded undici dispatcher: an `Agent` with a connector that
 * checks the host of EVERY connection (address literals too: `net`
 * connects them without lookup) and the port, and resolves the name with the guarded lookup. Fits
 * `undici.fetch`, `undici.request` and the global `fetch`.
 *
 * ```ts
 * import * as undici from 'undici';
 * const dispatcher = createGuardedDispatcher(undici, { agent: { keepAliveTimeout: 10_000 } });
 * await undici.fetch(url, { dispatcher });
 * ```
 *
 * The caller passes `undici`: the package has no dependency on it, the version is the
 * consumer's. The dispatcher carries a mark (`Symbol.for`) that `createSafeFetch` requires;
 * `compose()` keeps it.
 */
export function createGuardedDispatcher<D>(
  undici: UndiciModule<D>,
  options: GuardedDispatcherOptions = {},
): D {
  const { agent, ...guard } = options;
  if (agent?.connect !== undefined) {
    throw new Error(
      'createGuardedDispatcher: agent.connect: the connector is guarded, a custom one is set through options.connect',
    );
  }
  const dispatcher = new undici.Agent({
    ...agent,
    connect: createGuardedConnect(undici.buildConnector, guard),
  });
  if (typeof dispatcher === 'object' && dispatcher !== null) {
    // For createSafeFetch: it refuses a dispatcher without the mark (its connector is not known to be the guard).
    Object.defineProperty(dispatcher, GUARDED_DISPATCHER_BRAND, { value: true, enumerable: false });
    if (guard.allow !== undefined) {
      // For createSafeFetch: its URL check must admit exactly what this connector admits.
      Object.defineProperty(dispatcher, ALLOW_RULES_BRAND, {
        value: guard.allow,
        enumerable: false,
      });
    }
  }
  return dispatcher;
}
