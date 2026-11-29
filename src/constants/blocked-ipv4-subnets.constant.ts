/** IPv4 ranges requests never go to. All reserved and private ranges. */
export const BLOCKED_IPV4_SUBNETS: readonly string[] = Object.freeze([
  '0.0.0.0/8', // "this" host; 0.0.0.0 on Linux is loopback
  '10.0.0.0/8',
  '100.64.0.0/10', // CGNAT
  '127.0.0.0/8',
  '168.63.129.16/32', // Azure WireServer: a public range, but the target is the cloud guest agent
  '169.254.0.0/16', // link-local, the cloud metadata service
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4', // including 255.255.255.255
]);
