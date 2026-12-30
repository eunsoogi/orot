import { Platform, PlatformColor } from 'react-native';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appColors } from '../layout/appColors';

/** Share the app card surface; keep the platform separator independent of the fill. */
export const settingsListColors = {
  background: appColors.background,
  row: appColors.surface,
  separator:
    Platform.OS === 'ios' ? PlatformColor('separator') : appColors.border,
};

/** Between two groups of a settings page. */
export const settingsGroupGap = appSpacing.xl;

/** Match the Settings root list's surface and clipping for inset lists. */
export const settingsListSurface = {
  backgroundColor: settingsListColors.row,
  borderRadius: appRadii.xl,
  overflow: 'hidden',
} as const;

export const settingsInsetListSurface = {
  ...settingsListSurface,
  paddingHorizontal: appSpacing.lg,
} as const;

/** Running text on the same surface; a list keeps the height of its rows. */
export const settingsTextSurface = {
  ...settingsInsetListSurface,
  paddingVertical: appSpacing.md,
} as const;
