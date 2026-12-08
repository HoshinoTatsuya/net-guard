import { NET_GUARD_ERROR_CODE } from './constants/net-guard-error-code.constant';
import { netGuardError } from './net-guard-error';

/** `ERR_NET_GUARD_CLIENT_OPTION`: a client option would open a connection around the guarded agents. */
export function clientOptionError(factory: string, reason: string): NodeJS.ErrnoException {
  return netGuardError(NET_GUARD_ERROR_CODE.clientOption, `${factory}: ${reason}`);
}
