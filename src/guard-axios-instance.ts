import { axiosOptionRefusal } from './axios-option-refusal';
import { clientOptionError } from './client-option-error';
import { FIXED_AXIOS_KEYS } from './constants/fixed-axios-keys.constant';
import { refuseFixedKeys } from './refuse-fixed-keys';
import type { AxiosInstanceLike } from './types/axios-instance-like.type';
import type { FixedAxiosSettings } from './types/fixed-axios-settings.type';

/**
 * Installs the checks on an instance created with the guarded settings. A request interceptor, registered
 * first so that axios runs it after every interceptor added later, appends the check as the last
 * `transformRequest`: axios calls the transforms after the interceptors, with `this` = the config it then
 * hands to the adapter, so the check sees what the adapter will use. It also wraps `beforeRedirect` (each
 * redirect hop: the agents follow-redirects will use), and `create` returns a guarded child.
 */
export function guardAxiosInstance<I extends AxiosInstanceLike>(instance: I, fixed: FixedAxiosSettings): I {
  function lastTransform(this: Record<string, unknown>, data: unknown): unknown {
    const reason = axiosOptionRefusal(this, fixed);
    if (reason !== null) {
      throw clientOptionError('createGuardedAxios', reason);
    }
    return data;
  }
  const guardRedirect =
    (hook: unknown) =>
    (options: Record<string, unknown>, ...rest: unknown[]): void => {
      if (typeof hook === 'function') {
        hook(options, ...rest);
      }
      const agents = options.agents as { http?: unknown; https?: unknown } | undefined;
      if (agents?.http !== fixed.httpAgent || agents?.https !== fixed.httpsAgent) {
        throw clientOptionError('createGuardedAxios', 'beforeRedirect replaced the agents of the redirect');
      }
      if (options.socketPath !== undefined && options.socketPath !== null) {
        throw clientOptionError('createGuardedAxios', 'beforeRedirect set socketPath on the redirect');
      }
    };
  // The check itself runs in the last transform: it sees the config after every interceptor and transform.
  const intercept = (config: Record<string, unknown>): Record<string, unknown> => {
    const transforms = config.transformRequest;
    const list = transforms === undefined || transforms === null ? [] : [transforms].flat();
    config.transformRequest = [...list, lastTransform];
    config.beforeRedirect = guardRedirect(config.beforeRedirect);
    return config;
  };
  instance.interceptors.request.use(intercept as unknown as (config: object) => never);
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
