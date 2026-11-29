import type { DNS_RESOLVER } from '../constants/dns-resolver.constant';

/** Value of the `resolver` option: `'c-ares'` (the default) or `'system'`. */
export type DnsResolverKind = (typeof DNS_RESOLVER)[keyof typeof DNS_RESOLVER];
