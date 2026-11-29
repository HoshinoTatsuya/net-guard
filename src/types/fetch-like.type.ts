import type { FetchResponseLike } from './fetch-response-like.type';

/** A function of the `fetch` shape (the global one or from undici). */
export type FetchLike = (input: string | URL, init?: Record<string, unknown>) => Promise<FetchResponseLike>;
