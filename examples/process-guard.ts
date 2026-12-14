// The whole process: the built-in fetch, undici.fetch and http/https requests without an agent.
import { createAllowRules, installProcessGuard, type ProcessGuard } from '@hoshinotatsuya/net-guard';
import * as undici from 'undici';

// Call it at startup, before other modules keep a reference to a global agent. It rejects, and
// leaves nothing installed, if any of those clients still connects without the guard.
export function guardTheProcess(): Promise<ProcessGuard<undici.Agent>> {
  return installProcessGuard(undici, {
    // The application's own calls to an internal service go through the policy too.
    allow: createAllowRules([
      { origin: 'https://billing.internal:8443', addresses: ['10.20.0.0/24'], label: 'billing' },
    ]),
  });
}
