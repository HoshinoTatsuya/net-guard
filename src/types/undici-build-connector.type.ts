import type { UndiciConnector } from './undici-connector.type';

/**
 * `buildConnector` from `undici`: TLS/timeout settings -> a connector. The connector
 * type is taken from the passed function (any: `(options: never, callback: never) => unknown`).
 */
export type UndiciBuildConnector<C extends (options: never, callback: never) => unknown = UndiciConnector> = (
  options: never,
) => C;
