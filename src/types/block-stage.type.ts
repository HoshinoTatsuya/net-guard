import type { BLOCK_STAGE } from '../constants/block-stage.constant';

/** The step at which the guard refused. */
export type BlockStage = (typeof BLOCK_STAGE)[keyof typeof BLOCK_STAGE];
