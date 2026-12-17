import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

// The transcript flow follows the mockup's clear privacy header, review cards and blue editing surface.
export const transcriptEvidenceStyles = StyleSheet.create({
  container: { gap: appSpacing.lg, paddingTop: appSpacing.lg },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.screenTitle,
    fontWeight: '700',
    lineHeight: appLineHeights.screenTitle,
  },
  localNotice: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: appSpacing.md,
    paddingVertical: appSpacing.xs,
  },
  noticeCopy: { flex: 1 },
  reviewCard: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.xxl,
    borderWidth: 0,
    gap: appSpacing.md,
    padding: appSpacing.compact,
  },
  summary: {
    backgroundColor: appColors.surface,
    gap: appSpacing.sm,
    padding: appSpacing.tight,
  },
  summarySource: {
    alignSelf: 'flex-start',
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.full,
    color: appColors.primaryText,
    fontSize: appFontSizes.subhead,
    fontWeight: '700',
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.tight,
  },
  summaryTitle: {
    color: appColors.text,
    fontSize: appFontSizes.title1,
    fontWeight: '700',
  },
  copy: {
    color: appColors.secondary,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
  segments: { gap: appSpacing.md, paddingBottom: appSpacing.xs },
  segment: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.xl,
    borderWidth: 0,
    gap: appSpacing.tight,
    padding: appSpacing.compact,
  },
  // Keep the saved transcript timestamp and its two distinct actions in one compact row.
  savedSegment: { gap: appSpacing.xs, paddingVertical: appSpacing.xs },
  savedSegmentHeader: { marginHorizontal: appSpacing.tight },
  savedSegments: { gap: appSpacing.xs },
  // Keep editing beside the review header so controls do not add a separate row.
  segmentHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.xs,
  },
  editButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentHeader: {
    flex: 1,
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.md,
    justifyContent: 'space-between',
    minHeight: 44,
  },
  segmentHeaderLabels: {
    alignItems: 'center',
    flexDirection: 'row',
    flex: 1,
    flexWrap: 'wrap',
    gap: appSpacing.compact,
  },
  reviewBadge: {
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.full,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
  },
  reviewBadgeText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.footnote,
    fontWeight: '700',
  },
  origin: { color: appColors.secondary, fontSize: appFontSizes.caption },
  segmentBody: { gap: appSpacing.tight },
  audioRangeCopy: { flex: 1, gap: appSpacing.micro },
  audioCard: {
    backgroundColor: appColors.surface,
    gap: appSpacing.compact,
    paddingVertical: appSpacing.micro,
  },
  audioTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.md,
  },
  playButton: {
    alignItems: 'center',
    backgroundColor: appColors.primaryAction,
    borderRadius: appRadii.full,
    height: 56,
    justifyContent: 'center',
    width: 56,
  },
  range: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    flexShrink: 1,
  },
  playRangeButton: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.lg,
    flexDirection: 'row',
    gap: appSpacing.sm,
    minHeight: 44,
    paddingHorizontal: appSpacing.cozy,
    paddingVertical: appSpacing.sm,
  },
  playRangeLabel: {
    color: appColors.primaryText,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  textBubble: {
    backgroundColor: appColors.background,
    borderRadius: appRadii.lg,
    color: appColors.text,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
    paddingHorizontal: appSpacing.cozy,
    paddingVertical: appSpacing.sm,
  },
  verification: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    lineHeight: appLineHeights.footnote,
  },
  editor: {
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.xxl,
    gap: appSpacing.compact,
    padding: appSpacing.lg,
  },
  editorTitle: {
    color: appColors.text,
    fontSize: appFontSizes.title1,
    fontWeight: '700',
  },
  editorActions: { flexDirection: 'row', gap: appSpacing.sm },
  editorAction: { flex: 1 },
  history: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.subhead,
  },
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
});
