/** Node timers: a delay above the ceiling fires after 1 ms, so the ceiling is checked in the settings. */
export const TIMER = {
  maxDelayMs: 2_147_483_647,
} as const;
