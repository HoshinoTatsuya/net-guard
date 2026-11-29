/**
 * A `fetch` response that the safe fetch reads: status, headers and body.
 * Structural rather than the global `Response`: `undici.fetch` has its own `Response` class,
 * and its types diverge from the global one (the TypeScript DOM library,
 * `Symbol.dispose` on header iterators), so `fetch: undici.fetch` did not
 * compile on any undici major. At runtime the body is a WHATWG
 * `ReadableStream` of bytes (so in undici and the global fetch).
 */
export interface FetchResponseLike {
  readonly status: number;
  readonly statusText: string;
  /** Response type per the fetch specification; `'opaqueredirect'` is a redirect without status and `Location`. */
  readonly type?: string;
  readonly headers: { get(name: string): string | null };
  readonly body: { cancel(reason?: unknown): Promise<void> } | null;
}
