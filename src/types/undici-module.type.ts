/**
 * What the package needs from the undici module: `Agent` and `buildConnector`
 * (structural: the package has no dependency on undici, the caller passes the module).
 */
export interface UndiciModule<D> {
  readonly Agent: new (options: Record<string, unknown>) => D;
  readonly buildConnector: (options: never) => (options: never, callback: never) => unknown;
}
