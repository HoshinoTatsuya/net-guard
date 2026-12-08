/** The key requests are matched to rules by: `scheme//host:port`, all three canonical. */
export function allowRuleKey(scheme: string, host: string, port: number): string {
  return `${scheme}//${host}:${port}`;
}
