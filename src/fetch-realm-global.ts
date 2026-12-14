/**
 * The global object of the realm the built-in `fetch` comes from: the one whose dispatcher slots that
 * `fetch` reads. In a plain process it is `globalThis`. Under a runner that loads modules in a `vm`
 * context (Jest), `globalThis.fetch` is the main realm's function and reads the main realm's slots,
 * so writing only the context's `globalThis` would leave it unguarded. The realm is reached through
 * the `Function` constructor of that function's own realm (`fetch.constructor.constructor`: for a
 * plain and an async function alike); where code generation from strings is disabled, it falls back
 * to `globalThis`, and the probe of `installProcessGuard` then tells whether that was enough.
 */
export function fetchRealmGlobal(): object {
  const builtIn = (globalThis as { fetch?: unknown }).fetch as
    | { constructor?: { constructor?: unknown } }
    | undefined;
  const RealmFunction = builtIn?.constructor?.constructor;
  if (typeof RealmFunction === 'function') {
    try {
      const realm: unknown = (RealmFunction as (body: string) => () => unknown)('return globalThis')();
      if (typeof realm === 'object' && realm !== null) {
        return realm;
      }
    } catch {
      // Code generation from strings is disabled: fall back to this realm.
    }
  }
  return globalThis;
}
