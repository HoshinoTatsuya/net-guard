import { Agent } from 'node:http';

import { createGuardedAgents, createGuardedHttpAgent, createGuardedHttpsAgent } from './guarded-agent';
import { createGuardedProxyAgents } from './guarded-proxy-agents';
import { refuseNodeProxyConfig } from './refuse-node-proxy-config';
import { refuseNodeProxyOptions } from './refuse-node-proxy-options';

/** A proxy address nothing listens on: no test here opens a connection. */
const PROXY = 'http://127.0.0.1:9';
const PROXY_ENV = { HTTP_PROXY: PROXY, HTTPS_PROXY: PROXY };

/** Node 24.5 added `proxyEnv` to `http.Agent`; older 24.x ignore the setting. */
const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
const NODE_HAS_AGENT_PROXY = major > 24 || (major === 24 && minor >= 5);

describe('refuseNodeProxyOptions: the first line, the list of Node proxy settings', () => {
  it('proxyEnv is an exception that names the factory, the setting and the replacement', () => {
    expect(() => refuseNodeProxyOptions('someFactory', { proxyEnv: PROXY_ENV })).toThrow(
      /^someFactory: proxyEnv makes Node send the request to a proxy .* createGuardedProxyAgents/,
    );
  });

  it('an explicit undefined, other settings and an empty object pass, as Node ignores them', () => {
    expect(() => {
      refuseNodeProxyOptions('someFactory', { proxyEnv: undefined, keepAlive: true });
      refuseNodeProxyOptions('someFactory', {});
    }).not.toThrow();
  });
});

describe('refuseNodeProxyConfig: the second line, the proxy Node has already configured on the agent', () => {
  it('an own property under a kProxyConfig symbol with a value is an exception, null or another symbol is not', () => {
    const configured = { [Symbol('kProxyConfig')]: { href: PROXY } };
    const none = { [Symbol('kProxyConfig')]: null };
    const other = { [Symbol('kCapture')]: true };
    expect(() => refuseNodeProxyConfig('someFactory', configured)).toThrow(
      /^someFactory: Node has configured this agent to send requests to a proxy/,
    );
    expect(() => {
      refuseNodeProxyConfig('someFactory', none);
      refuseNodeProxyConfig('someFactory', other);
      refuseNodeProxyConfig('someFactory', new Agent());
    }).not.toThrow();
  });

  it('canary: a plain Agent with proxyEnv carries that symbol exactly on the Node lines that support proxyEnv', () => {
    const agent = new Agent({ proxyEnv: PROXY_ENV } as never);
    const configured = Object.getOwnPropertySymbols(agent).some(
      (symbol) =>
        symbol.description === 'kProxyConfig' &&
        (agent as unknown as Record<symbol, unknown>)[symbol] != null,
    );
    expect({ node: process.versions.node, configured }).toEqual({
      node: process.versions.node,
      configured: NODE_HAS_AGENT_PROXY,
    });
  });
});

describe('guarded agents refuse Node proxy settings at creation (the target would go to the proxy unchecked)', () => {
  it.each([
    ['createGuardedHttpAgent', () => createGuardedHttpAgent({ proxyEnv: PROXY_ENV } as never)],
    ['createGuardedHttpsAgent', () => createGuardedHttpsAgent({ proxyEnv: PROXY_ENV } as never)],
    ['createGuardedAgents', () => createGuardedAgents({ proxyEnv: PROXY_ENV } as never)],
    [
      'createGuardedProxyAgents',
      () => createGuardedProxyAgents({ proxy: PROXY, proxyEnv: PROXY_ENV } as never),
    ],
  ])('%s with proxyEnv is an exception pointing at createGuardedProxyAgents', (_name, create) => {
    expect(create).toThrow(/proxyEnv .*createGuardedProxyAgents\(\{ proxy \}\)/);
  });

  it('proxyEnv: undefined is the same as no setting: the agents are created', () => {
    expect(() => {
      createGuardedHttpAgent({ proxyEnv: undefined } as never);
      createGuardedHttpsAgent({ proxyEnv: undefined } as never);
      createGuardedProxyAgents({ proxy: PROXY, proxyEnv: undefined } as never);
    }).not.toThrow();
  });
});
