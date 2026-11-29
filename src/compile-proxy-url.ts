/** The proxy address from the settings: only `http://host:port` (with or without credentials); otherwise an exception. */
export function compileProxyUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = new URL(raw instanceof URL ? raw.href : raw);
  } catch {
    throw new Error('proxy: the proxy address does not parse as a URL');
  }
  if (url.protocol !== 'http:') {
    throw new Error(`proxy: an HTTP proxy with CONNECT (http://) is supported, got ${url.protocol}`);
  }
  return url;
}
