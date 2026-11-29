/** Tunnel through a proxy (`CONNECT`): response and wait ceilings. */
export const PROXY_TUNNEL = {
  /** A proxy response header longer than this means not an HTTP proxy: rejection. */
  maxResponseHeadBytes: 16 * 1024,
  /** Default tunnel wait, ms. */
  connectTimeoutMs: 10_000,
} as const;
