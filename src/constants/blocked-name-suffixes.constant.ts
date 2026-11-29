/**
 * Zones that lead into the internal network rather than the internet: special-use
 * (RFC 6761, 6762, 8375, ICANN .internal), undelegated and widely
 * used inside networks (.lan, .corp, .home). Your own organization's internal zone
 * goes into the `extraBlockedNameSuffixes` setting: the built-in list
 * describes only common zones and cloud metadata service names.
 *
 * .example, .test and .invalid are deliberately not here: they do not lead into the
 * internal network, and test fixtures are built on them.
 */
export const BLOCKED_NAME_SUFFIXES: readonly string[] = Object.freeze([
  'localhost',
  'local',
  'internal',
  'localdomain',
  'home.arpa',
  'lan',
  'corp',
  'home',
  // A cloud metadata service under a PUBLIC name: inside the cloud it resolves to
  // link-local, and the check by name is the only one that does not depend on
  // who resolves it (a proxy, another host).
  'metadata.tencentyun.com',
]);
