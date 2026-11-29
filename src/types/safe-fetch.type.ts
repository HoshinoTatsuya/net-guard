/** Safe fetch: the shape of the global `fetch`. */
export type SafeFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;
