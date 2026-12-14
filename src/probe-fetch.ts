/**
 * One probe request through a `fetch`: settles whatever happens (the guard's refusal is the expected
 * outcome and is recorded through `onBlocked`, not through this promise), within `timeoutMs`.
 */
export async function probeFetch(
  fetchFn: (input: string, init?: { signal?: AbortSignal }) => Promise<unknown>,
  url: string,
  timeoutMs: number,
): Promise<void> {
  try {
    const response = (await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) })) as {
      body?: { cancel?: () => Promise<void> } | null;
    };
    await response.body?.cancel?.();
  } catch {
    // The outcome is read from onBlocked: a refusal, a network error and a timeout all end the probe.
  }
}
