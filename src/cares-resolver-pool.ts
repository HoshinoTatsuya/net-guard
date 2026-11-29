import { getServers, Resolver } from 'node:dns';

/**
 * c-ares resolvers, one per lookup. `cancel()` in c-ares cancels ALL
 * queries of the resolver, so a shared per-process resolver would cancel other lookups
 * on the timeout of one. Creation costs ~0.2 ms (a c-ares channel), so
 * finished resolvers are reused; cancelled ones are not (their ECANCELLED is still
 * on the way). Servers are `dns.getServers()` at lookup time: a new `Resolver` does not
 * see the consumer's `dns.setServers()`, it reads resolv.conf.
 */
export class CaresResolverPool {
  /** How many free resolvers to keep. */
  static readonly #idleLimit = 16;
  static readonly #idle: Resolver[] = [];
  static #servers = '';

  static acquire(): Resolver {
    const servers = getServers();
    const key = servers.join(',');
    if (key !== CaresResolverPool.#servers) {
      CaresResolverPool.#idle.length = 0;
      CaresResolverPool.#servers = key;
    }
    const reused = CaresResolverPool.#idle.pop();
    if (reused !== undefined) {
      return reused;
    }
    const resolver = new Resolver();
    resolver.setServers(servers);
    return resolver;
  }

  /** Return a resolver whose lookup FINISHED (not cancelled); if the servers changed, it is not returned. */
  static release(resolver: Resolver): void {
    if (
      CaresResolverPool.#idle.length < CaresResolverPool.#idleLimit &&
      getServers().join(',') === CaresResolverPool.#servers
    ) {
      CaresResolverPool.#idle.push(resolver);
    }
  }
}
