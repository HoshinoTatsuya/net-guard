import { ALLOW_RULES_BRAND } from './constants/allow-rules-brand.constant';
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
 * consumer's.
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
  if (guard.allow !== undefined && typeof dispatcher === 'object' && dispatcher !== null) {
    // For createSafeFetch: its URL check must admit exactly what this connector admits.
    Object.defineProperty(dispatcher, ALLOW_RULES_BRAND, {
      value: guard.allow,
      enumerable: false,
    });
  }
  return dispatcher;
}
