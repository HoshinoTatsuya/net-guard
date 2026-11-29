/**
 * A stream body: by the redirect it is already read, and it cannot be sent a second time.
 * The sign is the shape, not the class: undici has its own `FormData`/`Blob`, and an allowlist
 * of classes would refuse them; a stream in every implementation has `getReader`, an async iterator
 * or `pipe` (a Node stream).
 */
export function isStreamBody(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) {
    return false;
  }
  const candidate = body as { getReader?: unknown; pipe?: unknown; [Symbol.asyncIterator]?: unknown };
  return (
    typeof candidate.getReader === 'function' ||
    typeof candidate.pipe === 'function' ||
    typeof candidate[Symbol.asyncIterator] === 'function'
  );
}
