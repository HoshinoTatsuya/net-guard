/**
 * Null-body statuses per the fetch specification that the `Response` constructor
 * accepts: a body with them is a `TypeError`. A fetch implementation is not required to return
 * `body === null` for them (a fake or a polyfill returns an empty stream).
 */
export const NULL_BODY_STATUSES: readonly number[] = Object.freeze([204, 205, 304]);
