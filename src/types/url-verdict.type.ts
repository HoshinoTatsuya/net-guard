import type { BlockStage } from './block-stage.type';

/** URL check rejection: step and reason (null from the check means the URL is acceptable). */
export interface UrlVerdict {
  readonly stage: BlockStage;
  readonly reason: string;
  /** The target host (or the whole URL if it did not parse). */
  readonly target: string;
  /** An allow rule naming the same host with another scheme or port (a near miss). */
  readonly rule?: string;
}
