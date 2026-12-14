import type { ClientRequest, IncomingMessage, RequestOptions } from 'node:http';

/**
 * One probe request through `http.get` or `https.get` WITHOUT an agent, so it takes the module's
 * `globalAgent`: settles on any outcome within `timeoutMs` (the refusal is read from `onBlocked`).
 */
export function probeRequest(
  get: (url: string, options: RequestOptions, callback: (res: IncomingMessage) => void) => ClientRequest,
  url: string,
  timeoutMs: number,
): Promise<void> {
  return new Promise<void>((resolve) => {
    const request = get(url, { timeout: timeoutMs }, (response) => {
      response.resume();
      resolve();
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve());
    request.on('close', () => resolve());
  });
}
