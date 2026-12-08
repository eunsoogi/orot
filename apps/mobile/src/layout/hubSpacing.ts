import { appSpacing } from './appSpacing';

/** Content gutters are applied once inside the shell's already reserved usable frame. */
export const hubSpacing = {
  horizontal: appSpacing.xl,
  item: appSpacing.lg,
  top: appSpacing.xxl,
  bottom: appSpacing.xxxl,
} as const;
