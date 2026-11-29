/**
 * Resolution of a name into ALL addresses, the `dns.promises.lookup(host, { all: true })` shape.
 * A port, so that the check can run without network and with a custom resolver.
 */
export type HostLookup = (host: string) => Promise<ReadonlyArray<{ readonly address: string }>>;
