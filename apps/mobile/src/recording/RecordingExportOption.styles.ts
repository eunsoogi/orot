import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export const recordingExportOptionStyles = StyleSheet.create({
  option: { alignItems: 'center', flexDirection: 'row', gap: appSpacing.cozy },
  listRow: { minHeight: 64, paddingVertical: appSpacing.cozy },
  compactIconTile: { width: 44, height: 44, borderRadius: appRadii.md },
  card: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.card,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 112,
    padding: appSpacing.lg,
  },
  stackedCard: { padding: 0 },
  stackedAction: {
    alignItems: 'stretch',
    flexDirection: 'column',
    gap: appSpacing.sm,
    padding: appSpacing.lg,
    paddingBottom: appSpacing.sm,
  },
  stackedDescription: {
    paddingHorizontal: appSpacing.lg,
    paddingBottom: appSpacing.lg,
  },
  // Keep the share glyph beside the compact icon, not in the scaled copy column.
  stackedHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  stackedCopy: { gap: appSpacing.tight },
  disabled: { opacity: 0.55 },
  iconTile: {
    alignItems: 'center',
    borderRadius: appRadii.control,
    height: 64,
    justifyContent: 'center',
    width: 64,
  },
  audioTile: { backgroundColor: appColors.primarySoft },
  transcriptTile: { backgroundColor: appColors.greenSoft },
  copy: { flex: 1, gap: appSpacing.tight },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
  },
  description: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  trailing: { alignItems: 'center', flexDirection: 'row', gap: appSpacing.sm },
});
