import type { ClientRequest, IncomingMessage } from 'node:http';

/**
 * got's `request` option as the guard implements it, in both forms `http.request` takes: the URL, got's
 * native options and the response callback (a request), or the options with the target in them and the
 * callback (got's cache path, cacheable-request).
 */
export type GuardedGotRequest = {
  (url: URL, options: Record<string, unknown>, callback?: (response: IncomingMessage) => void): ClientRequest;
  (options: Record<string, unknown>, callback?: (response: IncomingMessage) => void): ClientRequest;
};
