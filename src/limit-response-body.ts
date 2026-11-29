import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { netGuardError } from './net-guard-error';

/**
 * A response body with a ceiling: beyond `maxBytes` the stream fails with
 * `ERR_NET_GUARD_RESPONSE_TOO_LARGE`, the source is cancelled (the connection
 * is closed, nobody reads an endless response to the end). `done` fires exactly once:
 * end, error, cancellation by the reader or overflow.
 */
export function limitResponseBody(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  mapError: (error: unknown) => unknown,
  done: () => void,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let total = 0;
  let finished = false;
  const finish = (): void => {
    if (!finished) {
      finished = true;
      done();
    }
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try {
        chunk = await reader.read();
      } catch (error) {
        finish();
        controller.error(mapError(error));
        return;
      }
      if (chunk.done) {
        finish();
        controller.close();
        return;
      }
      total += chunk.value.byteLength;
      if (total > maxBytes) {
        finish();
        controller.error(
          netGuardError(
            NET_GUARD_ERROR_CODE.responseTooLarge,
            `response body is longer than the ceiling of ${maxBytes} bytes (maxResponseBytes)`,
          ),
        );
        await reader.cancel().catch(() => undefined);
        return;
      }
      controller.enqueue(chunk.value);
    },
    async cancel(reason) {
      finish();
      await reader.cancel(reason).catch(() => undefined);
    },
  });
}
