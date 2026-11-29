import type { UndiciConnectCallback } from './undici-connect-callback.type';
import type { UndiciConnectOptions } from './undici-connect-options.type';

/** An undici connector: `buildConnector(...)` and the `connect` option of `Agent`/`Pool`/`Client`. */
export type UndiciConnector = (options: UndiciConnectOptions, callback: UndiciConnectCallback) => unknown;
