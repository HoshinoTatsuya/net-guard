/** undici connection settings the guard looks at (structural: no dependency on undici). */
export interface UndiciConnectOptions {
  readonly hostname: string;
  readonly protocol?: string;
  readonly port?: string | number;
  readonly [key: string]: unknown;
}
