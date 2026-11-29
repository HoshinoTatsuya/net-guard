/**
 * What to do with a port in the host (`example.com:8080`, `[::1]:443`).
 *
 * - `legacy`: the `allowPort` option is not set: a port on a name or IPv4 is a rejection,
 *   `[IPv6]:port` is stripped (that is how WHATWG URL was parsed before 0.2.0);
 * - `forbid`: `allowPort: false`: a port is a rejection in any form, including `[IPv6]:port`;
 * - `strip`: `allowPort: true`: the port is stripped in any form.
 */
export const HOST_PORT_MODE = {
  legacy: 'legacy',
  forbid: 'forbid',
  strip: 'strip',
} as const;

export type HostPortMode = (typeof HOST_PORT_MODE)[keyof typeof HOST_PORT_MODE];
