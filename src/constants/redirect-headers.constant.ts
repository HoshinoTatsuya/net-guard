/** Headers on a redirect to another origin. */
export const REDIRECT_HEADERS = {
  /** Never go to another origin (as in undici): credentials and the `host` of the original request. */
  crossOriginDropped: ['authorization', 'cookie', 'proxy-authorization', 'host'],
} as const;
