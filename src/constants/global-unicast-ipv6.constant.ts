/**
 * Global unicast IPv6 (`2000::/3`, RFC 4291/3587) is the only
 * space from which a request can go to the internet. An address outside it (except
 * prefixes with an embedded IPv4, where the IPv4 decides) is not public: "we do not know
 * what this space is" means rejection, not a pass. Unallocated
 * IANA space used to be treated as public.
 */
export const GLOBAL_UNICAST_IPV6 = '2000::/3';
