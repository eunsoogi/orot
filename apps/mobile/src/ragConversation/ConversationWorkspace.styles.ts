import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

export const styles = StyleSheet.create({
  frame: { minHeight: 0 },
  single: { flexDirection: 'column' },
  host: { flex: 1, minWidth: 0, minHeight: 0 },
  row: { flex: 1, minHeight: 0, flexDirection: 'row' },
  compactTranscript: { flex: 1 },
  transcript: { minWidth: 0, minHeight: 0 },
  pane: {
    minHeight: 0,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: appColors.border,
  },
  hidden: { display: 'none' },
  // Avoid stacking extra blank lines between already accessible 44pt disclosures.
  activity: {
    paddingHorizontal: appSpacing.xl,
    paddingBottom: appSpacing.xl,
    gap: appSpacing.xs,
  },
  heading: { fontSize: appFontSizes.headline, fontWeight: '600' },
  secondary: { fontSize: appFontSizes.subhead, color: appColors.secondary },
});
