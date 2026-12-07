import type { ResolveAllAddresses } from './types/resolve-all-addresses.type';

/** The built-in resolver: the timeout CANCELS the query (c-ares), the callback counts once. */
export function resolveWithin(
  resolve: ResolveAllAddresses,
  hostname: string,
  timeoutMs: number,
): Promise<ReadonlyArray<{ readonly address: string }>> {
  return new Promise((done, reject) => {
    let settled = false;
    let cancel: Exclude<ReturnType<ResolveAllAddresses>, void> | undefined;
    const timer = setTimeout(() => {
      settled = true;
      // A cancel may name the real cause (a system lookup that never got a slot).
      const cause = cancel?.();
      reject(cause instanceof Error ? cause : new Error(`resolver did not answer within ${timeoutMs} ms`));
    }, timeoutMs);
    try {
      cancel =
        resolve(hostname, { all: true, order: 'verbatim' }, (error, addresses) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          if (error) {
            reject(error);
          } else {
            done(addresses);
          }
        }) ?? undefined;
    } catch (error) {
      settled = true;
      clearTimeout(timer);
      reject(error);
    }
  });
}
