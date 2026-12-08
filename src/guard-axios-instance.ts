import { axiosOptionRefusal } from './axios-option-refusal';
import { clientOptionError } from './client-option-error';
import { FIXED_AXIOS_KEYS } from './constants/fixed-axios-keys.constant';
import { refuseFixedKeys } from './refuse-fixed-keys';
import type { AxiosInstanceLike } from './types/axios-instance-like.type';
import type { AxiosInterceptorHandler } from './types/axios-interceptor-handler.type';
import type { AxiosRequestInterceptors } from './types/axios-request-interceptors.type';
import type { FixedAxiosSettings } from './types/fixed-axios-settings.type';

/**
 * Installs the checks on an instance created with the guarded settings. The check runs as the last
 * `transformRequest`: axios calls the transforms after the interceptors, with `this` = the config it then
 * hands to the adapter, so the check sees what the adapter will use. A request interceptor appends it:
 * not one registered with `use` (`clear()`, `eject()` or a new `handlers` array would drop it, and with
 * `transitional.legacyInterceptorReqResOrdering: false` axios runs a later interceptor after it, which can
 * replace the transform list), but one that the request manager's `forEach` hands to axios before and
 * after the caller's interceptors, so one of the two runs last in either order; the manager itself cannot
 * be replaced. The interceptor also wraps `beforeRedirect` (each redirect hop: the agents and modules
 * follow-redirects will use), and `create` returns a guarded child.
 */
export function guardAxiosInstance<I extends AxiosInstanceLike>(instance: I, fixed: FixedAxiosSettings): I {
  function lastTransform(this: Record<string, unknown>, data: unknown): unknown {
    const reason = axiosOptionRefusal(this, fixed);
    if (reason !== null) {
      throw clientOptionError('createGuardedAxios', reason);
    }
    return data;
  }
  const wrappers = new WeakSet<object>();
  const guardRedirect = (hook: unknown) => {
    const wrapper = (options: Record<string, unknown>, ...rest: unknown[]): void => {
      // follow-redirects makes the next hop with `nativeProtocols[protocol].request(options)`: a module
      // put there by the hook ignores the agents as `transport` would.
      const protocols = options.nativeProtocols as Record<string, unknown> | undefined;
      const before = protocols === undefined ? [] : [protocols['http:'], protocols['https:']];
      if (typeof hook === 'function') {
        hook(options, ...rest);
      }
      const after = options.nativeProtocols as Record<string, unknown> | undefined;
      if (
        after !== protocols ||
        (after !== undefined && (after['http:'] !== before[0] || after['https:'] !== before[1]))
      ) {
        throw clientOptionError(
          'createGuardedAxios',
          'beforeRedirect replaced the modules that make the redirect request (nativeProtocols)',
        );
      }
      const agents = options.agents as { http?: unknown; https?: unknown } | undefined;
      if (agents?.http !== fixed.httpAgent || agents?.https !== fixed.httpsAgent) {
        throw clientOptionError('createGuardedAxios', 'beforeRedirect replaced the agents of the redirect');
      }
      if (options.socketPath !== undefined && options.socketPath !== null) {
        throw clientOptionError('createGuardedAxios', 'beforeRedirect set socketPath on the redirect');
      }
    };
    wrappers.add(wrapper);
    return wrapper;
  };
  // Runs twice per request (first and last); the second run adds nothing the first already added.
  const intercept = (config: Record<string, unknown>): Record<string, unknown> => {
    const transforms = config.transformRequest;
    const list = transforms === undefined || transforms === null ? [] : [transforms].flat();
    if (list.at(-1) !== lastTransform) {
      config.transformRequest = [...list, lastTransform];
    }
    const hook = config.beforeRedirect;
    if (typeof hook !== 'function' || !wrappers.has(hook)) {
      config.beforeRedirect = guardRedirect(hook);
    }
    return config;
  };
  const handler: AxiosInterceptorHandler = Object.freeze({
    fulfilled: intercept,
    rejected: undefined,
    synchronous: false,
    runWhen: null,
  });
  const interceptors = instance.interceptors as unknown as { request: AxiosRequestInterceptors };
  const manager = interceptors.request;
  if (typeof manager?.forEach !== 'function') {
    throw new TypeError(
      'createGuardedAxios: the instance axios.create returned has no interceptors.request.forEach (not axios 1.x?)',
    );
  }
  const forEach = manager.forEach.bind(manager);
  Object.defineProperty(manager, 'forEach', {
    value: (visit: (handler: AxiosInterceptorHandler) => void): void => {
      visit(handler);
      forEach(visit);
      visit(handler);
    },
    writable: false,
    configurable: false,
    enumerable: false,
  });
  Object.defineProperty(interceptors, 'request', {
    value: manager,
    writable: false,
    configurable: false,
    enumerable: true,
  });
  const create = instance.create.bind(instance) as (config?: object) => I;
  Object.defineProperty(instance, 'create', {
    configurable: true,
    writable: true,
    value: (config: object = {}): I => {
      refuseFixedKeys('createGuardedAxios: create', config, FIXED_AXIOS_KEYS);
      return guardAxiosInstance(create(config), fixed);
    },
  });
  return instance;
}
