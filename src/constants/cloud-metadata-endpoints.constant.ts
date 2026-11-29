import { deepFreeze } from '../deep-freeze';

/**
 * Cloud metadata services: names, IPv4 and IPv6 at which an instance obtains
 * credentials and settings. The main SSRF target in a cloud. Every entry
 * is closed by the built-in policy, which a test checks (`cloud-metadata.spec.ts`):
 * an address outside the closed ranges (Azure WireServer 168.63.129.16 is a public
 * range) or a name in a public zone (`metadata.tencentyun.com`) is added to the
 * built-in lists explicitly.
 *
 * A reference, not a policy: outside the built-in policy it opens nothing.
 * Handy for your own checks and for analysing rejections (`onBlocked`).
 */
export const CLOUD_METADATA_ENDPOINTS = [
  {
    provider: 'aws',
    names: ['instance-data', 'instance-data.ec2.internal'],
    // IMDS; ECS task credentials; EKS Pod Identity.
    ipv4: ['169.254.169.254', '169.254.170.2', '169.254.170.23'],
    ipv6: ['fd00:ec2::254', 'fd00:ec2::23'],
  },
  {
    provider: 'gcp',
    names: ['metadata.google.internal', 'metadata'],
    ipv4: ['169.254.169.254'],
    ipv6: ['fd20:ce::254'],
  },
  {
    provider: 'azure',
    names: [],
    // IMDS; WireServer (guest agent, extensions) is an address from a public range.
    ipv4: ['169.254.169.254', '168.63.129.16'],
    ipv6: [],
  },
  {
    provider: 'yandex-cloud',
    // The GCE-compatible format, under the same name.
    names: ['metadata.google.internal'],
    ipv4: ['169.254.169.254'],
    ipv6: [],
  },
  {
    provider: 'alibaba-cloud',
    names: [],
    ipv4: ['100.100.100.200'],
    ipv6: [],
  },
  {
    provider: 'oracle-cloud',
    names: [],
    ipv4: ['169.254.169.254', '192.0.0.192'],
    ipv6: [],
  },
  {
    provider: 'digitalocean',
    names: [],
    ipv4: ['169.254.169.254'],
    ipv6: [],
  },
  {
    provider: 'tencent-cloud',
    // A public name that resolves to link-local inside the cloud.
    names: ['metadata.tencentyun.com'],
    ipv4: ['169.254.0.23'],
    ipv6: [],
  },
  {
    provider: 'openstack',
    names: [],
    ipv4: ['169.254.169.254'],
    ipv6: ['fe80::a9fe:a9fe'],
  },
] as const;

deepFreeze(CLOUD_METADATA_ENDPOINTS);
