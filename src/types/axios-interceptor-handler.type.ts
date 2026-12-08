/** The handler shape axios's `InterceptorManager.forEach` hands to `Axios.prototype.request`. */
export type AxiosInterceptorHandler = {
  fulfilled: (config: Record<string, unknown>) => Record<string, unknown>;
  rejected: undefined;
  synchronous: boolean;
  runWhen: null;
};
