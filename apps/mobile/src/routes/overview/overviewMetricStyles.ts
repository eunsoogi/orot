import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../../layout/appTypography';
import { appRadii } from '../../layout/appRadii';

const overviewMetricCardGap = 6;
const widgetSurface = {
  backgroundColor: appColors.overviewWidgetSurface,
  borderRadius: appRadii.xl,
  padding: appSpacing.lg,
};

/** Shared card, summary, and chart geometry stays inside Home's single scroll owner. */
export const overviewMetricStyles = StyleSheet.create({
  sections: { gap: appSpacing.lg },
  section: { gap: appSpacing.md },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    // Reserve the same heading geometry with or without the 44pt edit action.
    minHeight: 44,
    // Large system text must wrap before it can push the edit action offscreen.
    flexWrap: 'wrap',
  },
  edit: {
    minWidth: 44,
    minHeight: 44,
    maxWidth: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
    flexShrink: 1,
    maxWidth: '100%',
  },
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.lg,
    padding: appSpacing.cozy,
    gap: overviewMetricCardGap,
  },
  widgetShell: {
    ...widgetSurface,
    borderColor: appColors.border,
    borderWidth: StyleSheet.hairlineWidth,
  },
  // Only data tiles lose the passive outline; report-grid chrome has its own owner.
  metricWidgetShell: { ...widgetSurface, borderWidth: 0 },
  /** Preserve the card's spacing when headline content is grouped for accessibility. */
  metricSummary: { gap: overviewMetricCardGap },
  heartMetric: { gap: overviewMetricCardGap },
  metricStack: { gap: overviewMetricCardGap },
  heartNumber: {
    color: appColors.text,
    fontSize: appFontSizes.display,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heartSupportingNumber: {
    fontSize: appFontSizes.body,
    fontVariant: ['tabular-nums'],
  },
  recentChange: { alignSelf: 'stretch', maxWidth: '100%' },
  recentChangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  recentChangeStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  comparisonIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    // Reserve actual inline geometry, not only a flex basis that can collapse
    // toward the old 48pt minimum when the value columns consume the row.
    width: 200,
    flexShrink: 0,
    minWidth: 200,
    maxWidth: 200,
    gap: appSpacing.tight,
  },
  // A separate heading must not inherit the narrow inline identity width.
  comparisonIdentityFull: { width: '100%', maxWidth: '100%', minWidth: 0 },
  comparisonDivider: {
    alignSelf: 'stretch',
    width: StyleSheet.hairlineWidth,
    backgroundColor: appColors.border,
  },
  comparisonPeriods: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.xs,
  },
  comparisonPeriodsStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: appSpacing.sm,
    // Preserve full-width values and dates when space or scaled text is constrained.
  },
  comparisonTitle: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '700',
    flexShrink: 1,
  },
  comparisonStatistic: { color: appColors.secondary, flexShrink: 1 },
  comparisonPeriod: {
    flex: 1,
    minWidth: 0,
    gap: appSpacing.micro,
  },
  comparisonPeriodStacked: { alignItems: 'flex-start' },
  comparisonPeriodLabel: {
    color: appColors.text,
    fontWeight: '600',
    flexShrink: 1,
  },
  comparisonDateRange: { color: appColors.secondary, flexShrink: 1 },
  comparisonValue: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
    flexShrink: 1,
  },
  comparisonSummary: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: appSpacing.micro,
    flexShrink: 1,
  },
  comparisonSummaryLabel: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    flexShrink: 1,
  },
  comparisonSummaryCoverage: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    flexShrink: 1,
  },
  comparisonArrow: {
    color: appColors.secondary,
    fontSize: appFontSizes.title2,
    flexShrink: 0,
  },
  comparisonCoverage: { color: appColors.secondary, flexShrink: 1 },
  comparisonMetadata: { color: appColors.secondary, flexShrink: 1 },
  // The panel groups checkbox rows; each row owns its explicit checked state and selection cue.
  selectionPanel: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    borderWidth: 0,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
  },
  selectionPrompt: { marginBottom: appSpacing.xs },
  selectionDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: appColors.border,
  },
  selectionRow: {
    alignItems: 'center',
    alignSelf: 'stretch',
    flexDirection: 'row',
    gap: appSpacing.md,
    justifyContent: 'space-between',
    // Match Health Data's comfortable checkbox row target at larger text sizes.
    minHeight: 68,
    paddingVertical: appSpacing.compact,
  },
  selectionLabel: { flex: 1, gap: appSpacing.xs, minWidth: 0 },
  selectionTitle: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    fontWeight: '500',
  },
  selectionStatus: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    lineHeight: appLineHeights.footnote,
  },
  selectionMark: {
    alignItems: 'center',
    borderRadius: appRadii.full,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  selectionMarkSelected: { backgroundColor: appColors.primary },
  // Equal button slots stay paired when they fit and wrap into a stack when narrow.
  selectionActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
    marginTop: appSpacing.md,
  },
  selectionActionSlot: {
    flexBasis: 140,
    flexGrow: 1,
    minWidth: 128,
  },
  gridCard: { flexGrow: 0, flexShrink: 0 },
  cardTitle: { color: appColors.text, fontWeight: '700' },
  widgetTitle: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '700',
    flexShrink: 1,
  },
  widgetRowTitle: {
    color: appColors.text,
    fontSize: appFontSizes.subhead,
    fontWeight: '500',
    flexShrink: 1,
  },
  metricHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
    flexWrap: 'wrap',
  },
  metricIcon: {
    width: 22,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  number: {
    color: appColors.text,
    fontSize: appFontSizes.display,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  detail: { color: appColors.secondary, fontSize: appFontSizes.caption },
  chart: { width: '100%' },
});
