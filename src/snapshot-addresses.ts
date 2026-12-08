/**
 * The `addresses` of a rule copied once into a plain array: `undefined` stays `undefined`, anything
 * that is not an array stays as it is (the caller refuses it), and an accessor element is refused.
 */
export function snapshotAddresses(value: unknown, fail: (problem: string) => never): unknown {
  if (!Array.isArray(value)) {
    return value;
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const length = (descriptors.length as PropertyDescriptor).value as number;
  const copy: unknown[] = [];
  for (let position = 0; position < length; position++) {
    const descriptor = descriptors[position];
    if (descriptor === undefined) {
      fail(`addresses has a hole at ${position}`);
    } else if (!('value' in descriptor)) {
      fail(`addresses[${position}] is a getter or setter; a rule is plain data`);
    } else {
      copy.push(descriptor.value);
    }
  }
  return copy;
}
