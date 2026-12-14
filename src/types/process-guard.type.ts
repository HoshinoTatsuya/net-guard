import type { Agent as HttpAgent } from 'node:http';
import type { Agent as HttpsAgent } from 'node:https';

/** What `installProcessGuard` installed. */
export interface ProcessGuard<D> {
  /** The guarded dispatcher now in the global dispatcher slots (built-in `fetch`, the package's `fetch`). */
  readonly dispatcher: D;
  /** The guarded agents now in `http.globalAgent` and `https.globalAgent`. */
  readonly agents: { readonly http: HttpAgent; readonly https: HttpsAgent };
  /**
   * Puts back what was there before: the dispatcher slots and both global agents. It does not close
   * the dispatcher or the agents (connections in flight finish); call their `close()`/`destroy()`.
   */
  readonly restore: () => void;
}
