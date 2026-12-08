import type { Agent as HttpAgent } from 'node:http';
import type { Agent as HttpsAgent } from 'node:https';

/** The settings the guard fixes on the instance; a request may not change them. */
export interface FixedAxiosSettings {
  readonly httpAgent: HttpAgent;
  readonly httpsAgent: HttpsAgent;
}
