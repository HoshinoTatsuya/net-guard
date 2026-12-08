/**
 * The part of an axios instance the guard uses: the request interceptors and `create`. Written without
 * axios's types: `(config: object) => never` is the widest interceptor that axios's own `use` accepts.
 */
export interface AxiosInstanceLike {
  readonly interceptors: {
    readonly request: { use(onFulfilled: (config: object) => never): number };
  };
  create(config?: never): unknown;
}
