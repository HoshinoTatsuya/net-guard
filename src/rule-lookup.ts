import { BlockedDestinationError } from './blocked-destination.error';
import { canonicalTarget } from './canonical-target';
import { createCheckedLookup } from './checked-lookup';
import { BLOCK_STAGE } from './constants/block-stage.constant';
import type { GuardedLookupFunction } from './guarded-lookup';
import { reportAllowed } from './report-allowed';
import { ruleAdmitsAddress } from './rule-admits-address';
import type { CompiledAllowRule } from './types/compiled-allow-rule.type';
import type { RuleLookupDeps } from './types/rule-lookup-deps.type';

/**
 * The lookup a connection admitted by an allow rule connects with. The socket calls it, so the
 * check is on the very answer it connects to (DNS rebinding stays closed for allowed names too):
 * EVERY address must lie in the rule's addresses, otherwise the refusal is `rule-address`, with no
 * fallback to "public is fine". It resolves only the rule's own name: a call with another host
 * (`net` must not swap the name) is a refusal. A literal rule answers its literal without DNS.
 */
export function createRuleLookup(rule: CompiledAllowRule, deps: RuleLookupDeps): GuardedLookupFunction {
  return createCheckedLookup({
    resolve: deps.resolve,
    timeoutMs: deps.timeoutMs,
    onBlocked: deps.onBlocked,
    before(hostname) {
      if (canonicalTarget(hostname)?.text !== rule.host) {
        return {
          refuse: new BlockedDestinationError(
            hostname,
            `lookup of "${hostname}" through allow rule "${rule.label}", which names "${rule.host}": the connection asked for another host`,
            undefined,
            BLOCK_STAGE.host,
            rule.label,
          ),
        };
      }
      return rule.literal === null ? { name: rule.host } : { address: rule.literal };
    },
    judge(hostname, name, addresses) {
      if (addresses.length === 0) {
        return new BlockedDestinationError(
          hostname,
          `name "${name}" did not resolve to any address`,
          undefined,
          BLOCK_STAGE.emptyAnswer,
          rule.label,
        );
      }
      const outside = addresses.find(({ address }) => !ruleAdmitsAddress(rule, address, deps.nat64));
      return outside === undefined
        ? null
        : new BlockedDestinationError(
            hostname,
            `name "${name}" resolves to ${outside.address}, outside the addresses of allow rule "${rule.label}"`,
            outside.address,
            BLOCK_STAGE.ruleAddress,
            rule.label,
          );
    },
    admitted(addresses) {
      reportAllowed(
        {
          rule: rule.label,
          scheme: rule.scheme,
          target: rule.host,
          port: rule.port,
          address: addresses[0]?.address ?? '',
          via: deps.via,
        },
        deps.onAllowedByRule,
      );
    },
  });
}
