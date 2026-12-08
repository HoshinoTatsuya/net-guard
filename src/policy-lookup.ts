import { BlockedDestinationError } from './blocked-destination.error';
import { createCheckedLookup } from './checked-lookup';
import { classifyHost } from './classify-host';
import { compilePolicy } from './compile-policy';
import { BLOCK_STAGE } from './constants/block-stage.constant';
import { HOST_PORT_MODE } from './constants/host-port-mode.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import type { GuardedLookupFunction, GuardedLookupOptions } from './guarded-lookup';
import { isBlockedAddress } from './is-blocked-ip';
import { lookupTimeoutMs } from './lookup-timeout-ms';
import { pickResolve } from './pick-resolve';
import type { BlockStage } from './types/block-stage.type';
import type { CompiledAllowRule } from './types/compiled-allow-rule.type';

/**
 * The lookup of the built-in policy plus the settings: the host form, then EVERY address of the DNS
 * answer must be public. `nearMiss` names an allow rule that names the same host with another
 * scheme or port: it goes into the refusal (`rule`, a suffix of the reason), never admits.
 */
export function createPolicyLookup(
  options: GuardedLookupOptions,
  nearMiss: (host: string) => CompiledAllowRule | undefined = () => undefined,
): GuardedLookupFunction {
  // A typo in the settings is an exception here, at creation, not on a request.
  const policy = compilePolicy(options);
  const refusal = (hostname: string, reason: string, address: string | undefined, stage: BlockStage) => {
    const rule = nearMiss(hostname);
    return rule === undefined
      ? new BlockedDestinationError(hostname, reason, address, stage)
      : new BlockedDestinationError(
          hostname,
          `${reason}; allow rule "${rule.label}" names another scheme or port`,
          address,
          stage,
          rule.label,
        );
  };
  return createCheckedLookup({
    resolve: pickResolve(options),
    timeoutMs: lookupTimeoutMs(options.lookupTimeoutMs),
    onBlocked: options.onBlocked,
    before(hostname) {
      // A name from `net` carries no port; `[address]:port` here is not a name but a rejection.
      const classified = classifyHost(hostname, policy, HOST_PORT_MODE.forbid);
      if (classified.reason !== null) {
        return {
          refuse: refusal(hostname, classified.reason, undefined, BLOCK_STAGE.host),
        };
      }
      if (classified.literal) {
        return {
          address: classified.hostname.replace(IP_ADDRESS_SYNTAX.brackets, '$1'),
        };
      }
      return { name: classified.hostname };
    },
    judge(hostname, name, addresses) {
      if (addresses.length === 0) {
        return refusal(
          hostname,
          `name "${name}" did not resolve to any address`,
          undefined,
          BLOCK_STAGE.emptyAnswer,
        );
      }
      const blocked = addresses.find(({ address }) => isBlockedAddress(address, policy));
      return blocked === undefined
        ? null
        : refusal(
            hostname,
            `name "${name}" resolves to the non-public address ${blocked.address}`,
            blocked.address,
            BLOCK_STAGE.address,
          );
    },
  });
}
