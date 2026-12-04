import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';

export const recordingExportOptionStyles = StyleSheet.create({
  option: { alignItems: 'center', flexDirection: 'row', gap: 14 },
  listRow: { minHeight: 64, paddingVertical: 14 },
  compactIconTile: { width: 44, height: 44, borderRadius: 10 },
  card: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 112,
    padding: 16,
  },
  stackedCard: { padding: 0 },
  stackedAction: {
    alignItems: 'stretch',
    flexDirection: 'column',
    gap: 8,
    padding: 16,
    paddingBottom: 8,
  },
  stackedDescription: { paddingHorizontal: 16, paddingBottom: 16 },
  // Keep the share glyph beside the compact icon, not in the scaled copy column.
  stackedHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  stackedCopy: { gap: 5 },
  disabled: { opacity: 0.55 },
  iconTile: {
    alignItems: 'center',
    borderRadius: 14,
    height: 64,
    justifyContent: 'center',
    width: 64,
  },
  audioTile: { backgroundColor: appColors.primarySoft },
  transcriptTile: { backgroundColor: appColors.greenSoft },
  copy: { flex: 1, gap: 5 },
  title: { color: appColors.text, fontSize: 17, fontWeight: '700' },
  description: { color: appColors.secondary, fontSize: 14, lineHeight: 20 },
  trailing: { alignItems: 'center', flexDirection: 'row', gap: 8 },
});
