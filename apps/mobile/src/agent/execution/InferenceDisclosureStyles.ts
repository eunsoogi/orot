import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appRadii } from '../../layout/appRadii';
import { appFontSizes, appLineHeights } from '../../layout/appTypography';

/** Tightens page-sheet spacing from its measured window, including keyboard-shortened height. */
export function isCompactDisclosureWindow(
  width: number,
  height: number,
): boolean {
  return width < 380 || height < 560;
}

/** Groups the permission facts and decisions within the sheet's scrolling page. */
export const disclosureStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: appColors.background,
  },
  panel: {
    // The system sheet supplies its own presentation height and rounded edge.
    flex: 1,
    backgroundColor: appColors.background,
    overflow: 'hidden',
  },
  grabber: {
    // Reserve the previous 26pt top inset outside the scroller so text cannot cover the cue.
    marginTop: appSpacing.sm,
    marginBottom: appSpacing.cozy,
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: appRadii.full,
    backgroundColor: appColors.secondary,
  },
  compactGrabber: { marginTop: appSpacing.tight, marginBottom: appSpacing.sm },
  content: {
    paddingHorizontal: appSpacing.xl,
    paddingBottom: appSpacing.xl,
    gap: appSpacing.cozy,
  },
  compactContent: {
    paddingHorizontal: appSpacing.cozy,
    paddingBottom: appSpacing.lg,
    gap: appSpacing.md,
  },
  header: { gap: appSpacing.md },
  compactHeader: { gap: appSpacing.sm },
  summary: { gap: appSpacing.cozy, backgroundColor: appColors.background },
  compactSummary: { gap: appSpacing.md },
  icon: {
    width: 48,
    height: 48,
    borderRadius: appRadii.full,
    backgroundColor: appColors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: appFontSizes.heading,
    lineHeight: appLineHeights.heading,
    fontWeight: '700',
  },
  subtitle: {
    color: appColors.secondary,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
  },
  card: {
    padding: appSpacing.xl,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    gap: appSpacing.compact,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: appColors.border,
  },
  compactCard: { padding: appSpacing.cozy },
  row: { gap: appSpacing.xs },
  scopeParagraphs: { gap: appSpacing.md },
  label: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
  },
  value: {
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
    fontWeight: '600',
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: appColors.border,
  },
  expand: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: appSpacing.md,
    paddingHorizontal: appSpacing.xl,
    borderRadius: appRadii.card,
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderWidth: StyleSheet.hairlineWidth,
  },
  expandText: {
    flex: 1,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
    fontWeight: '600',
  },
  notice: { gap: appSpacing.tight },
  noticeTitle: {
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.body,
    fontWeight: '600',
  },
  noticeBody: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  footer: {
    paddingHorizontal: appSpacing.xl,
    paddingTop: appSpacing.md,
    gap: appSpacing.compact,
  },
  compactFooter: {
    paddingHorizontal: appSpacing.cozy,
    paddingTop: appSpacing.sm,
    gap: appSpacing.sm,
  },
  footerNote: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    lineHeight: appLineHeights.footnote,
    textAlign: 'center',
    marginBottom: appSpacing.xs,
  },
  sectionTitle: {
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
    marginVertical: appSpacing.sm,
  },
  message: {
    gap: appSpacing.tight,
    padding: appSpacing.md,
    backgroundColor: appColors.surface,
    marginBottom: appSpacing.sm,
    borderRadius: appRadii.md,
  },
  code: { fontFamily: 'monospace', fontSize: appFontSizes.caption },
  error: {
    color: appColors.danger,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
});
