import { LIBUV_THREADPOOL } from './constants/libuv-threadpool.constant';

/** The libuv pool size `UV_THREADPOOL_SIZE` asks for, as libuv clamps it. */
export function libuvPoolSize(env: NodeJS.ProcessEnv): number {
  const parsed = Number(env.UV_THREADPOOL_SIZE);
  return Number.isInteger(parsed) && parsed >= 1
    ? Math.min(parsed, LIBUV_THREADPOOL.maxSize)
    : LIBUV_THREADPOOL.defaultSize;
}
