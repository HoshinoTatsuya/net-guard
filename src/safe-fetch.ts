import { allowRulesOf } from './allow-rules-of';
import { BlockedDestinationError } from './blocked-destination.error';
import { compileUrlCheck } from './compile-url-check';
import { ALLOW_RULES_BRAND } from './constants/allow-rules-brand.constant';
import { GUARDED_DISPATCHER_BRAND } from './constants/guarded-dispatcher-brand.constant';
import { NET_GUARD_DEFAULTS } from './constants/net-guard-defaults.constant';
import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { NULL_BODY_STATUSES } from './constants/null-body-statuses.constant';
import { TIMER } from './constants/timer.constant';
import { limitResponseBody } from './limit-response-body';
import { netGuardError } from './net-guard-error';
import { redirectInit } from './redirect-init';
import { refuseAllowOption } from './refuse-allow-option';
import { reportBlocked } from './report-blocked';
import { requireInteger } from './require-integer';
import type { FetchLike } from './types/fetch-like.type';
import type { FetchResponseLike } from './types/fetch-response-like.type';
import type { SafeFetch } from './types/safe-fetch.type';
import type { SafeFetchOptions } from './types/safe-fetch-options.type';
import { valueText } from './value-text';

export type { SafeFetch } from './types/safe-fetch.type';

/**
 * A `fetch` whose SSRF protection is not only by address: EVERY redirect
 * is checked again (scheme, port, host) before the request, there are at most
 * `maxRedirects` redirects, the response body is no longer than `maxResponseBytes`, and the whole
 * request, with redirects and reading the body, takes no longer than `timeoutMs`. The connection
 * goes through the guarded dispatcher (name → addresses, DNS rebinding, literals).
 *
 * ```ts
 * import * as undici from 'undici';
 * const safeFetch = createSafeFetch({ dispatcher: createGuardedDispatcher(undici), fetch: undici.fetch });
 * const response = await safeFetch(userUrl); // BlockedDestinationError / ERR_NET_GUARD_* on rejection
 * ```
 *
 * Rejections: `BlockedDestinationError` (URL or redirect), `ERR_NET_GUARD_TOO_MANY_REDIRECTS`,
 * `ERR_NET_GUARD_RESPONSE_TOO_LARGE` (while reading the body or right away by `content-length`),
 * `ERR_NET_GUARD_FETCH_TIMEOUT`. With `redirect: 'manual'` in the request the redirect
 * is returned as is; with `'error'` the redirect becomes an error.
 *
 * A fetch implementation that hides the redirect (`type: 'opaqueredirect'`, status 0, as
 * in a browser) gives a `TypeError`: such a redirect can be neither checked nor followed,
 * and returning it as the response would silently return nothing. The `timeoutMs` timer does not
 * hold the process after the response is returned: a body nobody reads does not prevent exiting.
 */
export function createSafeFetch(options: SafeFetchOptions): SafeFetch {
  if (options.dispatcher === undefined || options.dispatcher === null) {
    throw new Error(
      'createSafeFetch: a guarded dispatcher (createGuardedDispatcher) is required: the URL check sees only ' +
        'the host form, while a name resolving to an internal address and DNS rebinding are closed by the connection connector',
    );
  }
  refuseAllowOption(
    options,
    'createSafeFetch',
    'the safe fetch takes the allow rules from its dispatcher: pass allow to createGuardedDispatcher',
  );
  // Only a dispatcher createGuardedDispatcher marked (or its compose(): undici returns a Proxy over
  // the same Agent, so the mark reads through). A plain undici.Agent was accepted before, and then
  // only the URL syntax was checked: a name resolving to an internal address went through.
  const marked =
    (typeof options.dispatcher === 'object' || typeof options.dispatcher === 'function') &&
    options.dispatcher !== null &&
    (options.dispatcher as { [GUARDED_DISPATCHER_BRAND]?: unknown })[GUARDED_DISPATCHER_BRAND] === true;
  if (!marked) {
    throw new Error(
      'createSafeFetch: the dispatcher is not one createGuardedDispatcher returned: with another dispatcher ' +
        '(a plain undici.Agent, a RetryAgent or ProxyAgent around it) a name resolving to an internal address and DNS ' +
        'rebinding are not checked. Build it with createGuardedDispatcher(undici, { agent, connect, proxy, ...policy }); ' +
        'interceptors go through its compose(), which keeps the guard. A dispatcher from net-guard before 0.11.0 carries ' +
        'no mark: use 0.11.0 or later for both',
    );
  }
  // The allow rules come from the dispatcher (createGuardedDispatcher records them), so the URL check
  // and the connector cannot disagree.
  const carried = (options.dispatcher as { [ALLOW_RULES_BRAND]?: unknown })[ALLOW_RULES_BRAND];
  const rules = allowRulesOf(carried, 'createSafeFetch: the allow rules of the dispatcher');
  const check = compileUrlCheck(options, rules, 'createSafeFetch');
  const maxRedirects = requireInteger(
    'maxRedirects',
    options.maxRedirects ?? NET_GUARD_DEFAULTS.maxRedirects,
    0,
    100,
  );
  const maxBytes = requireInteger(
    'maxResponseBytes',
    options.maxResponseBytes ?? NET_GUARD_DEFAULTS.maxResponseBytes,
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const timeoutMs = requireInteger(
    'timeoutMs',
    options.timeoutMs ?? NET_GUARD_DEFAULTS.fetchTimeoutMs,
    1,
    TIMER.maxDelayMs,
  );
  const { dispatcher, onBlocked } = options;
  const sensitive = (options.sensitiveHeaders ?? []).map((name) => {
    // An invalid header name is an exception here, not a token silently left in place.
    try {
      new Headers([[name, '']]);
    } catch {
      throw new Error(`createSafeFetch: sensitiveHeaders: "${valueText(name)}" is not a header name`);
    }
    return name.toLowerCase();
  });
  const fetchImpl: FetchLike = options.fetch ?? (globalThis.fetch as FetchLike);

  return async (input, init = {}) => {
    const timeout = netGuardError(
      NET_GUARD_ERROR_CODE.fetchTimeout,
      `request did not finish within ${timeoutMs} ms (timeoutMs), including redirects and reading the body`,
    );
    const controller = new AbortController();
    // Everything that can throw on the input comes BEFORE the timer: an unparseable URL, a bad
    // header or a signal that is not an AbortSignal used to leave a live `timeoutMs` timer
    // (30 s by default, holding the process) because the throw happened outside the try.
    const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
    const mapError = (error: unknown): unknown => (controller.signal.reason === timeout ? timeout : error);
    let url = new URL(input instanceof URL ? input.href : input);
    let request: { method: string; headers: Headers; body: unknown } = {
      method: (init.method ?? 'GET').toUpperCase(),
      headers: new Headers(init.headers),
      body: init.body,
    };
    const timer = setTimeout(() => controller.abort(timeout), timeoutMs);
    try {
      for (let redirects = 0; ; redirects++) {
        const verdict = check(url);
        if (verdict !== null) {
          const error = new BlockedDestinationError(
            verdict.target,
            verdict.reason,
            undefined,
            verdict.stage,
            verdict.rule,
          );
          reportBlocked(error, onBlocked);
          throw error;
        }
        let response: FetchResponseLike;
        try {
          response = await fetchImpl(url, {
            ...init,
            ...request,
            redirect: 'manual',
            signal,
            dispatcher,
          });
        } catch (error) {
          throw mapError(error);
        }
        if (response.type === 'opaqueredirect' && init.redirect !== 'manual') {
          throw new TypeError(
            'the fetch implementation hid the redirect (opaqueredirect): the address is not visible, so it can be ' +
              'neither checked nor followed; use an implementation with the real status and Location (undici, the Node global fetch)',
          );
        }
        const location = response.headers.get('location');
        if (
          [301, 302, 303, 307, 308].includes(response.status) &&
          location !== null &&
          init.redirect !== 'manual'
        ) {
          await response.body?.cancel().catch(() => undefined);
          if (init.redirect === 'error') {
            throw new TypeError(`redirect ${response.status} with redirect: 'error'`);
          }
          if (redirects >= maxRedirects) {
            throw netGuardError(
              NET_GUARD_ERROR_CODE.tooManyRedirects,
              `more than ${maxRedirects} redirects (maxRedirects); the last one points to ${location}`,
            );
          }
          const next = new URL(location, url);
          request = redirectInit(request, response.status, url, next, sensitive);
          url = next;
          continue;
        }
        // A bodyless response comes before the content-length check: for HEAD and 304 it names the length
        // of a representation that is not in the response, and the body ceiling does not apply to it.
        if (
          response.body === null ||
          NULL_BODY_STATUSES.includes(response.status) ||
          request.method === 'HEAD'
        ) {
          await response.body?.cancel().catch(() => undefined);
          clearTimeout(timer);
          const bodyless =
            response.body === null
              ? (response as Response)
              : new Response(null, {
                  status: response.status,
                  statusText: response.statusText,
                  headers: response.headers as Headers,
                });
          // Every hop is a separate request with redirect: 'manual', so the address and the redirect flag
          // are its own. Set them on a rebuilt response always; on the implementation's response if there was a redirect.
          if (bodyless !== response || (redirects > 0 && Object.isExtensible(bodyless))) {
            Object.defineProperties(bodyless, {
              url: { value: url.href },
              redirected: { value: redirects > 0 },
            });
          }
          return bodyless;
        }
        const declared = Number(response.headers.get('content-length'));
        if (Number.isFinite(declared) && declared > maxBytes) {
          await response.body?.cancel().catch(() => undefined);
          throw netGuardError(
            NET_GUARD_ERROR_CODE.responseTooLarge,
            `response body of ${declared} bytes exceeds the ceiling of ${maxBytes} (maxResponseBytes)`,
          );
        }
        const limited = new Response(
          limitResponseBody(response.body as ReadableStream<Uint8Array>, maxBytes, mapError, () =>
            clearTimeout(timer),
          ),
          {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers as Headers,
          },
        );
        // The response is rebuilt (for the body ceiling), so the address and the redirect flag are carried over.
        Object.defineProperties(limited, {
          url: { value: url.href },
          redirected: { value: redirects > 0 },
        });
        // From here the timer guards only reading the body: it does not hold a process that abandoned the body.
        timer.unref();
        return limited;
      }
    } catch (error) {
      clearTimeout(timer);
      throw error;
    }
  };
}
