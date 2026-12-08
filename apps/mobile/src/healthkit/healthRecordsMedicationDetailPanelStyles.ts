import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

export const medicationSelectionStyles = StyleSheet.create({
  content: {
    gap: appSpacing.md,
    paddingHorizontal: appSpacing.xl,
    paddingTop: appSpacing.xl,
    paddingBottom: appSpacing.bottom,
  },
  scroll: { flex: 1, minHeight: 0 },
  header: { gap: appSpacing.cozy, marginBottom: appSpacing.sm },
  titleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  title: {
    color: appColors.text,
    flexShrink: 1,
    fontSize: appFontSizes.heading,
    fontWeight: '700',
  },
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
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
  },
  selectedPeriod: {
    backgroundColor: appColors.primaryAction,
    borderColor: appColors.primaryAction,
  },
  periodText: { color: appColors.text, fontSize: appFontSizes.footnote },
  selectedPeriodText: { color: appColors.onPrimary, fontWeight: '700' },
  count: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  error: { color: appColors.danger, marginBottom: appSpacing.sm },
  option: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.lg,
    borderWidth: 1,
    gap: appSpacing.xs,
    minHeight: 56,
    padding: appSpacing.cozy,
  },
  selectedOption: { borderColor: appColors.primaryAction, borderWidth: 2 },
  optionTitle: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '700',
  },
  optionDetail: { color: appColors.secondary, fontSize: appFontSizes.footnote },
});

export const medicationHistoryStyles = StyleSheet.create({
  content: {
    gap: appSpacing.md,
    paddingHorizontal: appSpacing.xl,
    paddingTop: appSpacing.xl,
    paddingBottom: appSpacing.bottom,
  },
  scroll: { flex: 1, minHeight: 0 },
  header: { gap: appSpacing.cozy, marginBottom: appSpacing.sm },
  historyTitle: {
    color: appColors.text,
    fontSize: appFontSizes.title1,
    fontWeight: '700',
  },
  optionTitle: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '700',
  },
  optionDetail: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  medicationSummary: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.lg,
    borderWidth: 0,
    gap: appSpacing.tight,
    padding: appSpacing.cozy,
  },
});
