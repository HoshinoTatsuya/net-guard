import type { ClientRequestArgs, AgentOptions as HttpAgentOptions } from 'node:http';
import { Agent as HttpAgent } from 'node:http';
import type { AgentOptions as HttpsAgentOptions } from 'node:https';
import { Agent as HttpsAgent } from 'node:https';
import type { Duplex } from 'node:stream';

import { createConnectionGuard } from './connection-guard';
import type { ConnectionGuardOptions } from './connection-guard-options';
import { DEFAULT_PORT } from './constants/default-port.constant';
import { refuseNodeProxyConfig } from './refuse-node-proxy-config';
import { refuseNodeProxyOptions } from './refuse-node-proxy-options';
import { splitGuardOptions } from './split-guard-options';
import type { ConnectionGuard } from './types/connection-guard.type';

/**
 * Agent settings: the usual `http(s).Agent` settings (except `lookup`, which is our own, and
 * `proxyEnv`, with which Node would hand the target to a proxy unchecked) and the guard.
 */
export type GuardedAgentOptions<T extends HttpAgentOptions> = Omit<T, 'lookup' | 'proxyEnv'> &
  ConnectionGuardOptions;

type ConnectCallback = (err: Error | null, stream: Duplex) => void;
type Connect = (options: ClientRequestArgs, callback?: ConnectCallback) => Duplex;

/** The default host of `net.connect` when no host is set. */
const NET_DEFAULT_HOST = 'localhost';

/**
 * The shared part of `createConnection` of both agents. Repeats the branching of
 * `net.connect` itself: with `path` it is a unix socket (the host is not looked at): rejection; a host that is
 * a literal (`net` connects WITHOUT `lookup`) is checked here, together with
 * the port; a name goes to the guarded `lookup`, which request settings cannot
 * replace. A rejection goes through the agent callback (the request gets `'error'` with
 * `BlockedDestinationError`), no socket is created.
 */
function guardedConnect(
  guard: ConnectionGuard,
  scheme: 'http:' | 'https:',
  defaultPort: number,
  options: ClientRequestArgs,
  callback: ConnectCallback | undefined,
  connect: Connect,
): Duplex {
  const admission = options.path
    ? { error: guard.refuseSocketPath(options.path) }
    : guard.admit(scheme, options.host || NET_DEFAULT_HOST, options.port, defaultPort);
  const { error } = admission;
  if (error === null) {
    // The admission's lookup: the policy one, or the one bound to the allow rule that named the origin.
    return connect({ ...options, lookup: admission.lookup }, callback);
  }
  if (callback === undefined) {
    throw error;
  }
  // Asynchronously, like a resolver rejection: the agent does not expect the callback before the return.
  process.nextTick(() => (callback as (err: Error) => void)(error));
  // The `node:http` agent takes a socket EITHER by return OR by callback; here it is by callback
  // with an error, and the return must be empty (otherwise the agent would take it as a socket).
  return undefined as unknown as Duplex;
}

/**
 * Splits the settings into the guard and the agent settings; the agent's `lookup` is the guarded one.
 * Node's own proxy settings (`proxyEnv`) are an exception: with them the request goes to a proxy
 * with the target as a string, and neither `createConnection` nor `lookup` would see the target.
 */
function splitOptions<T extends HttpAgentOptions>(
  factory: string,
  options: GuardedAgentOptions<T>,
): { guard: ConnectionGuard; agent: T } {
  refuseNodeProxyOptions(factory, options);
  const { guard: guardOptions, rest } = splitGuardOptions(options);
  // A typo in the settings is an exception when the agent is created.
  const guard = createConnectionGuard(guardOptions, 'agent', factory);
  // A `lookup` from the settings (if it came around the types) is replaced with the guarded one;
  // `createConnection` passes the admission's lookup to every connection anyway.
  return {
    guard,
    agent: { ...rest, lookup: guard.lookups.guarded } as unknown as T,
  };
}

class GuardedHttpAgent extends HttpAgent {
  readonly #guard: ConnectionGuard;

  constructor(options: HttpAgentOptions, guard: ConnectionGuard, factory: string) {
    super(options);
    refuseNodeProxyConfig(factory, this);
    this.#guard = guard;
  }

  override createConnection(options: ClientRequestArgs, callback?: ConnectCallback): Duplex {
    return guardedConnect(this.#guard, 'http:', DEFAULT_PORT.http, options, callback, (guarded, done) =>
      super.createConnection(guarded, done),
    );
  }
}

class GuardedHttpsAgent extends HttpsAgent {
  readonly #guard: ConnectionGuard;

  constructor(options: HttpsAgentOptions, guard: ConnectionGuard, factory: string) {
    super(options);
    refuseNodeProxyConfig(factory, this);
    this.#guard = guard;
  }

  override createConnection(options: ClientRequestArgs, callback?: ConnectCallback): Duplex {
    return guardedConnect(this.#guard, 'https:', DEFAULT_PORT.https, options, callback, (guarded, done) =>
      super.createConnection(guarded, done),
    );
  }
}

/**
 * An `http.Agent` that does not connect to a non-public target in ANY host
 * form. `new http.Agent({ lookup: guardedLookup })` does not give that: for a host that is a
 * literal (`http://169.254.169.254/`, `http://127.0.0.1/`) `net` connects
 * WITHOUT `lookup`. Here the literal and the port are checked in `createConnection`, a name
 * through the guarded lookup (DNS rebinding is closed by the same DNS answer),
 * `socketPath` is a rejection. Node's own proxy setting `proxyEnv` is an exception at creation:
 * for a proxy use `createGuardedProxyAgents`.
 *
 * ```ts
 * const agent = createGuardedHttpAgent({ keepAlive: true });
 * http.get('http://169.254.169.254/', { agent }); // 'error': BlockedDestinationError
 * ```
 */
export function createGuardedHttpAgent(options: GuardedAgentOptions<HttpAgentOptions> = {}): HttpAgent {
  const factory = 'createGuardedHttpAgent';
  const { guard, agent } = splitOptions(factory, options);
  return new GuardedHttpAgent(agent, guard, factory);
}

/** The same for `https.Agent`: the check happens before the TCP connection, TLS does not start. */
export function createGuardedHttpsAgent(options: GuardedAgentOptions<HttpsAgentOptions> = {}): HttpsAgent {
  const factory = 'createGuardedHttpsAgent';
  const { guard, agent } = splitOptions(factory, options);
  return new GuardedHttpsAgent(agent, guard, factory);
}

/**
 * A pair of `http` and `https` agents with one policy. Clients with redirects
 * (axios, got, follow-redirects) pick the agent by the protocol of the TARGET: if only
 * https is guarded, a redirect to `http://10.0.0.1/` goes through the global
 * agent without the guard. Give the client both.
 *
 * ```ts
 * const agents = createGuardedAgents();
 * axios.get(url, { httpAgent: agents.http, httpsAgent: agents.https, proxy: false });
 * got(url, { agent: agents });
 * ```
 */
export function createGuardedAgents(options: GuardedAgentOptions<HttpsAgentOptions> = {}): {
  readonly http: HttpAgent;
  readonly https: HttpsAgent;
} {
  // One guard for both agents: the policy and the allow rules are compiled once, and both agents
  // resolve through the same guarded lookup (the scheme of each connection is passed to admit()).
  const factory = 'createGuardedAgents';
  const { guard, agent } = splitOptions(factory, options);
  return {
    http: new GuardedHttpAgent(agent, guard, factory),
    https: new GuardedHttpsAgent(agent, guard, factory),
  };
}
