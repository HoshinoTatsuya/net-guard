import { REDIRECT_HEADERS } from './constants/redirect-headers.constant';
import { isStreamBody } from './is-stream-body';

/**
 * Settings of the next request after a redirect, by the fetch rules: 303 (and
 * 301/302 for POST) become GET without a body; credentials, `host` and the headers from `sensitive`
 * do not go to another origin. A redirect that requires
 * sending a stream body again (307/308) is a `TypeError`, as in fetch: the stream
 * is already read, and a request without the body would be a different request.
 */
export function redirectInit(
  init: { method: string; headers: Headers; body: unknown },
  status: number,
  from: URL,
  to: URL,
  sensitive: readonly string[] = [],
): { method: string; headers: Headers; body: unknown } {
  const toGet =
    status === 303 ? init.method !== 'HEAD' : (status === 301 || status === 302) && init.method === 'POST';
  const headers = new Headers(init.headers);
  if (toGet) {
    for (const name of [
      'content-type',
      'content-length',
      'content-encoding',
      'content-language',
      'content-location',
    ]) {
      headers.delete(name);
    }
  }
  if (from.origin !== to.origin) {
    // Credentials do not go to another origin (as in browsers and fetch).
    for (const name of [...REDIRECT_HEADERS.crossOriginDropped, ...sensitive]) {
      headers.delete(name);
    }
  }
  if (!toGet && isStreamBody(init.body)) {
    throw new TypeError(
      `redirect ${status} to ${to.href} requires sending the request body again, but the body is a stream ` +
        'that is already read; pass the body as a string/bytes/Blob or handle the redirect yourself (redirect: manual)',
    );
  }
  return toGet
    ? { method: 'GET', headers, body: undefined }
    : { method: init.method, headers, body: init.body };
}
