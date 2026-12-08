import type { ClientRequest, IncomingMessage } from 'node:http';

/** got's `request` option as the guard implements it: the URL, got's native options, the response callback. */
export type GuardedGotRequest = (
  url: URL,
  options: Record<string, unknown>,
  callback?: (response: IncomingMessage) => void,
) => ClientRequest;
