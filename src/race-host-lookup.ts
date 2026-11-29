import type { HostLookup } from './types/host-lookup.type';

/** The caller's own `lookup`: it cannot be cancelled, the timeout only releases the wait. */
export function raceHostLookup(
  lookup: HostLookup,
  hostname: string,
  timeoutMs: number,
): Promise<ReadonlyArray<{ readonly address: string }>> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    lookup(hostname),
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`resolver did not answer within ${timeoutMs} ms`)),
        timeoutMs,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}
