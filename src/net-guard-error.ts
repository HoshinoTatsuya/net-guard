/** A package error with a code from `NET_GUARD_ERROR_CODE` (not a guard rejection: a ceiling, a timeout, a proxy). */
export function netGuardError(code: string, message: string, cause?: unknown): NodeJS.ErrnoException {
  return Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code });
}
