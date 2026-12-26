import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { materialLibraryFacePadding } from '../layout/MaterialLibrarySwipeRow';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export const recordingLibraryStyles = StyleSheet.create({
  container: {
    gap: appSpacing.lg,
  },
  libraryHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: appSpacing.md,
  },
  swipeActionSlot: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: appSpacing.sm,
  },
  swipeDelete: {
    borderRadius: appRadii.full,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: appSpacing.xs,
    backgroundColor: appColors.dangerAction,
  },
  swipeDeleteText: {
    color: appColors.onDanger,
    fontWeight: '700',
    textAlign: 'center',
  },
  // The route provides the native usable width; the list adds no separate cap.
  libraryLane: {
    alignSelf: 'center',
    width: '100%',
    minWidth: 0,
    gap: appSpacing.md,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.title3,
    fontWeight: '700',
  },
  // Lets the shared page title shrink beside the new-recording button.
  pageTitle: { flexShrink: 1 },
  copy: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  list: {
    borderRadius: appRadii.xl,
    overflow: 'hidden',
    backgroundColor: appColors.surface,
  },
  materialContent: { paddingVertical: materialLibraryFacePadding },
  item: {
    gap: appSpacing.tight,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: appColors.border,
    padding: appSpacing.lg,
    backgroundColor: appColors.surface,
  },
  summaryActionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
  summaryAction: {
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    gap: appSpacing.sm,
    minHeight: 44,
  },
  listPlaybackButton: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 44,
    height: 44,
    flexShrink: 0,
    borderRadius: appRadii.full,
    overflow: 'hidden',
  },
  summaryText: { flex: 1, minWidth: 0, gap: appSpacing.micro },
  summaryTitle: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '700',
  },
  reviewBadge: {
    borderRadius: appRadii.full,
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.xs,
  },
  reviewNeeds: { backgroundColor: appColors.warningSurface },
  reviewComplete: { backgroundColor: appColors.primarySoft },
  reviewUnavailable: { backgroundColor: appColors.surface },
  // The failure text is a sentence of several lines, which a capsule distorts.
  deletionFailed: {
    borderRadius: appRadii.sm,
    backgroundColor: appColors.dangerSurface,
  },
  deletionFailedText: {
    color: appColors.danger,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
  },
  reviewNeedsText: {
    color: appColors.warning,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
  },
  reviewCompleteText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
  },
  reviewUnavailableText: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
  },
  itemActions: { alignItems: 'flex-end' },
  actions: { flexDirection: 'row', gap: appSpacing.sm, flexWrap: 'wrap' },
  detail: {
    gap: appSpacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: appColors.border,
    paddingTop: appSpacing.md,
  },
  detailMetadata: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  playbackCard: {
    gap: appSpacing.compact,
    borderWidth: 0,
    borderColor: appColors.border,
    borderRadius: appRadii.control,
    padding: appSpacing.md,
    backgroundColor: appColors.surface,
  },
  playbackRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.md,
  },
  playbackCopy: {
    flex: 1,
    color: appColors.text,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  playbackTimes: { flexDirection: 'row', justifyContent: 'space-between' },
  progressTrack: {
    height: 4,
    borderRadius: appRadii.xxs,
    backgroundColor: appColors.border,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: appRadii.xxs,
    backgroundColor: appColors.primaryAction,
  },
  deleteProgress: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.sm,
    minHeight: 44,
  },
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
});
