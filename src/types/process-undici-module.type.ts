import type { UndiciModule } from './undici-module.type';

/** The undici module as `installProcessGuard` needs it: the dispatcher parts plus the global setter. */
export interface ProcessUndiciModule<D> extends UndiciModule<D> {
  readonly setGlobalDispatcher: (dispatcher: D) => void;
  /**
   * undici 8: wraps a dispatcher for readers of the old handler API (Node 24's built-in `fetch`).
   * undici 8.0.0 does not put one into the first global slot itself; 8.12.4 does.
   */
  readonly Dispatcher1Wrapper?: new (
    dispatcher: D,
  ) => unknown;
  /** The package's own `fetch`; when present, its process-wide use is probed too. */
  readonly fetch?: (input: string, init?: { signal?: AbortSignal }) => Promise<unknown>;
}
