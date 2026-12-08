// Allow rules: the application's own internal origins, each pinned to the addresses it may resolve to.
import {
  type AllowedEvent,
  createAllowRules,
  createGuardedAgents,
  createGuardedDispatcher,
  createSafeFetch,
} from '@hoshinotatsuya/net-guard';
import * as undici from 'undici';

const log = {
  debug: (event: AllowedEvent) => console.debug('allowed', event.rule, event.target, event.address),
};

const allow = createAllowRules([
  { origin: 'https://models.internal:8443', addresses: ['10.20.0.0/24'], label: 'models' },
  { origin: 'http://10.0.0.5:8080', label: 'legacy-billing' },
]);
// The application's own calls:
const internal = createGuardedDispatcher(undici, { allow, onAllowedByRule: (e) => log.debug(e) });
// User-supplied URLs: a separate dispatcher WITHOUT rules.
const userFetch = createSafeFetch({ dispatcher: createGuardedDispatcher(undici), fetch: undici.fetch });

// The same rules object for every client of the application's own calls; the safe fetch takes them
// from its dispatcher.
export const internalAgents = createGuardedAgents({ allow });
export const internalFetch = createSafeFetch({ dispatcher: internal, fetch: undici.fetch });
export { userFetch };

// Early validation of a configured URL: the requested side only, no DNS. 'models' or null.
export const modelsRule = allow.match('https://models.internal:8443/v1/models');
