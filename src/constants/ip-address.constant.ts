/** Sizes and masks of IPv4/IPv6 address arithmetic. */
export const IP_ADDRESS = {
  /** Bytes in an IPv4 address. */
  ipv4Bytes: 4,
  /** Bytes in an IPv6 address. */
  ipv6Bytes: 16,
  /** 16-bit groups in an IPv6 address. */
  ipv6Groups: 8,
  /** Bytes in an IPv6 group. */
  ipv6GroupBytes: 2,
  /** The radix of an IPv6 group. */
  ipv6GroupRadix: 16,
  /** Into how many parts the `::` shorthand splits an IPv6 address (there is only one). */
  ipv6CompressedParts: 2,
  /** Bits in a byte. */
  bitsPerByte: 8,
  /** Shift from a bit index to a byte index: log2(bitsPerByte). */
  bitToByteShift: 3,
  /** The largest IPv4 octet value. */
  octetMax: 255,
  /** Mask of the low byte. */
  byteMask: 0xff,
  /** The high bit of a byte. */
  highBit: 0x80,
  /** The smallest and largest port number in a host (`0` is never a connection). */
  portMin: 1,
  portMax: 65535,
} as const;
