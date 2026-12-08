import { isIP } from 'node:net';

import { allowRulesOf } from './allow-rules-of';
import { assertRulesFitPolicy } from './assert-rules-fit-policy';
import { BlockedDestinationError } from './blocked-destination.error';
import { classifyHost } from './classify-host';
import { compileAllowedPorts } from './compile-allowed-ports';
import { compilePolicy } from './compile-policy';
import type { ConnectionGuardOptions } from './connection-guard-options';
import { BLOCK_STAGE } from './constants/block-stage.constant';
import { HOST_PORT_MODE } from './constants/host-port-mode.constant';
import { IP_ADDRESS } from './constants/ip-address.constant';
import { IP_ADDRESS_SYNTAX } from './constants/ip-address-syntax.constant';
import { findAllowRule } from './find-allow-rule';
import { lookupTimeoutMs } from './lookup-timeout-ms';
import { nearMissRule } from './near-miss-rule';
import { pickResolve } from './pick-resolve';
import { createPolicyLookup } from './policy-lookup';
import { reportAllowed } from './report-allowed';
import { reportBlocked } from './report-blocked';
import { createRuleLookup } from './rule-lookup';
import type { AllowedEvent } from './types/allowed-event.type';
import type { BlockStage } from './types/block-stage.type';
import type { ConnectionGuard } from './types/connection-guard.type';
import { valueText } from './value-text';

/**
 * Build the check; a typo in the settings or in the allow rules, or a rule the settings also
 * forbid, is an exception here, not on a request. `via` names the client in allow events.
 */
export function createConnectionGuard(
  options: ConnectionGuardOptions,
  via: AllowedEvent['via'],
  where: string,
): ConnectionGuard {
  const policy = compilePolicy(options);
  const ports = compileAllowedPorts(options.allowedPorts);
  const rules = allowRulesOf(options.allow, where);
  if (rules !== null) {
    assertRulesFitPolicy(rules, policy, where);
  }
  const { onBlocked, onAllowedByRule } = options;
  const guarded = createPolicyLookup(options, (host) => nearMissRule(rules, host));
  const deps = {
    resolve: pickResolve(options),
    timeoutMs: lookupTimeoutMs(options.lookupTimeoutMs),
    onBlocked,
    onAllowedByRule,
    nat64: policy.nat64,
    via,
  };
  const ruleLookups = new Map((rules?.rules ?? []).map((rule) => [rule, createRuleLookup(rule, deps)]));
  const reported = (error: BlockedDestinationError): { error: BlockedDestinationError } => {
    reportBlocked(error, onBlocked);
    return { error };
  };
  /** A refusal of a host some rule names with another scheme or port carries that rule. */
  const refusal = (
    host: string,
    reason: string,
    address: string | undefined,
    stage: BlockStage = BLOCK_STAGE.host,
  ): { error: BlockedDestinationError } => {
    const near = nearMissRule(rules, host);
    return near === undefined
      ? reported(new BlockedDestinationError(host, reason, address, stage))
      : reported(
          new BlockedDestinationError(
            host,
            `${reason}; allow rule "${near.label}" names another scheme or port`,
            address,
            stage,
            near.label,
          ),
        );
  };
  return {
    lookups: Object.freeze({
      guarded,
      rules: Object.freeze([...ruleLookups.values()]),
    }),
    admit(scheme, host, port, defaultPort) {
      // Only plain TCP and TLS: http2 takes any URL (`ftp://`, `ws://`), and a scheme the guard was not
      // asked about must not become "http" by default.
      if (scheme !== 'http:' && scheme !== 'https:') {
        return reported(
          new BlockedDestinationError(
            host,
            `scheme ${valueText(scheme)} is not a connection the guard checks (http: or https:)`,
            undefined,
            BLOCK_STAGE.scheme,
          ),
        );
      }
      const number = port === undefined || port === null || port === '' ? defaultPort : Number(port);
      // A port outside 1-65535 is refused also with allowedPorts 'any': the connectors turn 0 (and the
      // proxy and http2 paths turned NaN) into the default port, so the decision would not be the connection.
      if (!Number.isInteger(number) || number < IP_ADDRESS.portMin || number > IP_ADDRESS.portMax) {
        return refusal(
          host,
          `port ${valueText(port)} is not a TCP port (an integer from ${IP_ADDRESS.portMin} to ${IP_ADDRESS.portMax})`,
          undefined,
          BLOCK_STAGE.port,
        );
      }
      const rule = findAllowRule(rules?.byKey, scheme, host, number, defaultPort);
      const ruleLookup = rule === undefined ? undefined : ruleLookups.get(rule);
      if (rule !== undefined && ruleLookup !== undefined) {
        if (rule.literal !== null) {
          // A literal connects without DNS: the admission is the connection's only check.
          reportAllowed(
            {
              rule: rule.label,
              scheme: rule.scheme,
              target: rule.host,
              port: rule.port,
              address: rule.literal,
              via,
            },
            onAllowedByRule,
          );
        }
        return { error: null, lookup: ruleLookup, rule: rule.label, port: number };
      }
      const reason = classifyHost(host, policy, HOST_PORT_MODE.forbid).reason;
      if (reason !== null) {
        const literal = isIP(host.replace(IP_ADDRESS_SYNTAX.brackets, '$1')) === 0 ? undefined : host;
        return refusal(host, reason, literal);
      }
      if (ports !== null && !ports.has(number)) {
        const allowed = [...ports].join(', ');
        return refusal(
          host,
          `port ${valueText(port)} is outside the allowed ones (${allowed}): the allowedPorts setting`,
          undefined,
          BLOCK_STAGE.port,
        );
      }
      return { error: null, lookup: guarded, rule: null, port: number };
    },
    refuseSocketPath(path) {
      return reported(
        new BlockedDestinationError(
          path,
          `connection through the unix socket "${path}" (socketPath) is not a network target`,
          undefined,
          BLOCK_STAGE.socketPath,
        ),
      ).error;
    },
  };
}
