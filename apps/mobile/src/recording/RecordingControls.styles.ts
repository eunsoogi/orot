import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Where the title starts below the safe top. The page itself starts at the safe
 * top, so whatever scrolls there passes under the top buttons without a band. */
export const recordingTitleTop = appSpacing.md;

export const recordingControlStyles = StyleSheet.create({
  review: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
    paddingTop: recordingTitleTop,
  },
  headerTitle: { flex: 1, minWidth: 0 },
  container: {
    flex: 1,
    minHeight: 0,
    // Route content starts below the safe area; only individual controls center their contents.
    justifyContent: 'flex-start',
    gap: appSpacing.sm,
    paddingHorizontal: appSpacing.md,
    paddingBottom: appSpacing.md,
    backgroundColor: appColors.background,
  },
  back: { alignSelf: 'flex-start' },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.screenTitle,
    fontWeight: '700',
  },
  copy: {
    color: appColors.secondary,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.callout,
  },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
    minHeight: 68,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
    borderRadius: appRadii.lg,
    backgroundColor: appColors.surface,
  },
  consentSelected: { backgroundColor: appColors.primarySoft },
  consentCopy: { flex: 1, gap: appSpacing.xs },
  // Consent and its supporting guidance stay grouped when the screen widens.
  guidancePanel: { gap: appSpacing.lg },
  consentTitle: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
    fontWeight: '600',
  },
  consentCheckedText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  headingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: appSpacing.md,
    // The title starts at the shared page gutter, clear of the top buttons.
    marginBottom: appSpacing.xs,
    paddingHorizontal: appSpacing.sm,
  },
  history: {
    width: 44,
    height: 44,
    borderRadius: appRadii.full,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  consentIndicator: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    width: 44,
  },
  localNotice: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: appSpacing.sm,
    minHeight: 44,
  },
  localNoticeText: {
    // This is quiet local-storage context, rather than another consent or action card.
    color: appColors.secondary,
    flexShrink: 1,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.subhead,
  },
  recordingStatus: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
  status: {
    color: appColors.text,
    fontSize: appFontSizes.title3,
    fontWeight: '700',
  },
  liveStatus: { color: appColors.danger },
  liveDot: {
    backgroundColor: appColors.danger,
    borderRadius: appRadii.full,
    height: 12,
    width: 12,
  },
  duration: { color: appColors.secondary, fontSize: appFontSizes.body },
  result: { gap: appSpacing.sm },
  stage: { flex: 1, minHeight: 0 },
  stageContent: { flexGrow: 1, paddingBottom: appSpacing.md },
  stageBody: {
    // The viewport centers short content; large text grows naturally and scrolls.
    flexGrow: 1,
    justifyContent: 'center',
    alignSelf: 'center',
    width: '100%',
    maxWidth: 480,
    gap: appSpacing.md,
    paddingTop: appSpacing.md,
  },
  stageText: { textAlign: 'center' },
  error: { color: appColors.danger, fontSize: appFontSizes.callout },
  probe: {
    gap: appSpacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: appSpacing.md,
  },
});
