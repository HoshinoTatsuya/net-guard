/** Audit event: an allow rule admitted a connection (`onAllowedByRule`). For the operator log. */
export interface AllowedEvent {
  /** The rule label. */
  readonly rule: string;
  /** `http:` (plain TCP) or `https:` (TLS). */
  readonly scheme: 'http:' | 'https:';
  /** The requested host, canonical: the rule's name or literal. */
  readonly target: string;
  /** The requested port. */
  readonly port: number;
  /** The address connected to: the first address of the checked DNS answer, or the literal. */
  readonly address: string;
  /** The client the connection went through. */
  readonly via: 'agent' | 'undici' | 'http2' | 'proxy-tunnel';
}
