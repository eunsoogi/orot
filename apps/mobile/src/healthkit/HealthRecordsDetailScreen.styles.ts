import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';

export const healthRecordsDetailStyles = StyleSheet.create({
  panelScroll: { flex: 1, minHeight: 0 },
  // The detail title starts at the shared Settings page gutter.
  container: {
    gap: 12,
    ...pageHeadingStyles.inset,
    paddingBottom: 28,
  },
  header: { gap: 14, marginBottom: 8 },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  // The shared Settings page title only yields width to the local Back button.
  title: { flexShrink: 1 },
  description: { color: appColors.secondary, lineHeight: 20 },
  periods: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  period: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 44,
    justifyContent: 'center',
  },
  selectedPeriod: {
    backgroundColor: appColors.primaryAction,
    borderColor: appColors.primaryAction,
  },
  periodText: { color: appColors.text, fontSize: 13 },
  selectedPeriodText: { color: appColors.onPrimary, fontWeight: '700' },
  summaryCard: {
    backgroundColor: appColors.surface,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
  },
  summaryIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryCopy: { flex: 1, gap: 6 },
  summaryTitle: { color: appColors.text, fontSize: 18, fontWeight: '700' },
  count: { color: appColors.secondary, fontSize: 13 },
  error: { color: appColors.danger, marginBottom: 8 },
});
