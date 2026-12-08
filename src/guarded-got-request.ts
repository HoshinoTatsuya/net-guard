import type { Agent as HttpAgent } from 'node:http';
import { request as httpRequest } from 'node:http';
import type { Agent as HttpsAgent } from 'node:https';
import { request as httpsRequest } from 'node:https';

import { clientOptionError } from './client-option-error';
import type { GuardedGotRequest } from './types/guarded-got-request.type';

/**
 * got's `request` option: the function got calls with the native options it built, after every hook.
 * It connects only through the guarded agent of the URL's protocol, and refuses what would connect
 * around it (measured with got 16.2.0 against a loopback server, `scripts/consumer-matrix.sh`):
 * another agent, `false` or none (Node's global agent), `createConnection`, `socketPath` (unix sockets),
 * `h2session` (a session the caller opened). With this function as `request`, `http2: true` never reaches
 * got's own http2 pool: got hands the request to the function with the https agent.
 */
export function guardedGotRequest(http: HttpAgent, https: HttpsAgent): GuardedGotRequest {
  const refuse = (reason: string): never => {
    throw clientOptionError('createGuardedGot', reason);
  };
  return (url, options, callback) => {
    const secure = url.protocol === 'https:';
    if (!secure && url.protocol !== 'http:') {
      refuse(`the scheme ${url.protocol} is not http: or https:`);
    }
    if (options.agent !== (secure ? https : http)) {
      refuse(
        `the ${secure ? 'https' : 'http'} agent is not the guarded one (false and none mean Node's global agent)`,
      );
    }
    if (options.createConnection !== undefined) {
      refuse('createConnection opens the socket without the agent');
    }
    if (options.socketPath !== undefined) {
      refuse('a unix socket (socketPath, enableUnixSockets) connects without the host check');
    }
    if (options.h2session !== undefined) {
      refuse('h2session sends the request over a session the guard never checked');
    }
    return secure ? httpsRequest(url, options, callback) : httpRequest(url, options, callback);
  };
}
