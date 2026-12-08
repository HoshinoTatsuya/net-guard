import type { AxiosInterceptorHandler } from './axios-interceptor-handler.type';

/** The part of axios's request `InterceptorManager` that `Axios.prototype.request` calls. */
export type AxiosRequestInterceptors = {
  forEach?: (visit: (handler: AxiosInterceptorHandler) => void) => void;
};
