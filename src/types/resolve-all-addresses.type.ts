import type { LookupAddress, LookupAllOptions } from 'node:dns';

/**
 * A resolver returning ALL addresses (the `dns.lookup` shape with `all: true`). It may
 * return a cancel function: it is called when the answer is no longer needed (timeout),
 * so a cancellable resolver (c-ares) frees the query, not only the caller. A cancel that
 * returns an `Error` names the real cause of the timeout, and the caller gets that error instead
 * of the generic "did not answer" (the system resolver: the lookup never left the package queue).
 */
export type ResolveAllAddresses = (
  hostname: string,
  options: LookupAllOptions,
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
  // biome-ignore lint/suspicious/noConfusingVoidType: a consumer resolver without cancellation is declared as returning void, and it must fit
) => (() => Error | void) | undefined | void;
