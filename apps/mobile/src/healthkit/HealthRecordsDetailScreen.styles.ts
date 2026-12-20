import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

export const healthRecordsDetailStyles = StyleSheet.create({
  panelScroll: { flex: 1, minHeight: 0 },
  // The detail title starts at the shared Settings page gutter.
  container: {
    gap: appSpacing.md,
    paddingHorizontal: pageHeadingStyles.inset.paddingHorizontal,
    paddingBottom: appSpacing.bottom,
  },
  header: { gap: appSpacing.cozy, marginBottom: appSpacing.sm },
  unhostedTitleInset: { paddingTop: pageHeadingStyles.inset.paddingTop },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  // The shared Settings page title only yields width to the local Back button.
  title: { flexShrink: 1 },
  description: {
    color: appColors.secondary,
    lineHeight: appLineHeights.subhead,
  },
  periods: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  period: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.card,
    borderWidth: 1,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
    minHeight: 44,
    justifyContent: 'center',
  },
  selectedPeriod: {
    backgroundColor: appColors.primaryAction,
    borderColor: appColors.primaryAction,
  },
  periodText: { color: appColors.text, fontSize: appFontSizes.footnote },
  selectedPeriodText: { color: appColors.onPrimary, fontWeight: '700' },
  summaryCard: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
    padding: appSpacing.cozy,
  },
  summaryIcon: {
    width: 44,
    height: 44,
    borderRadius: appRadii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryCopy: { flex: 1, gap: appSpacing.tight },
  summaryTitle: {
    color: appColors.text,
    fontSize: appFontSizes.title3,
    fontWeight: '700',
  },
  count: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  error: { color: appColors.danger, marginBottom: appSpacing.sm },
});
