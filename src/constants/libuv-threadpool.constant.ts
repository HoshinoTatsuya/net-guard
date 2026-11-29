/** The libuv thread pool: the default size and the upper bound of `UV_THREADPOOL_SIZE`. */
export const LIBUV_THREADPOOL = {
  defaultSize: 4,
  maxSize: 1024,
} as const;
