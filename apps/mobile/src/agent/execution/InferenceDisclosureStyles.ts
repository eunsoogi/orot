import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appRadii } from '../../layout/appRadii';
import { appFontSizes, appLineHeights } from '../../layout/appTypography';

/** Gaps and edges of the consent page. `useDisclosureFit` adds them to the measured
 * parts, so the styles below and that sum must keep reading the same values. */
export const disclosurePageSpacing = {
  top: appSpacing.sm,
  gap: appSpacing.tight,
  /** Smallest space under the buttons when the window has no bottom safe area. */
  bottom: appSpacing.lg,
} as const;

/** Two labels such as `동의하고 전송` fit side by side from this column width. */
export const sideBySideMinWidth = 264;

/** Tight spacing keeps the whole consent on one page; the text sizes stay as they were. */
export const disclosureStyles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  // SafeAreaLayout adds the system inset; the column owns any space above it.
  scrollEnd: { paddingBottom: appSpacing.none },
  page: { flexGrow: 1 },
  // Beside the rail when the page does not scroll, and inside the scroll view when it does.
  column: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: appSpacing.lg,
    paddingTop: disclosurePageSpacing.top,
    gap: disclosurePageSpacing.gap,
  },
  body: { gap: disclosurePageSpacing.gap },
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
    paddingHorizontal: appSpacing.sm,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.md,
  },
  facts: { paddingVertical: appSpacing.xs },
  // A long name or larger text moves the value under its label instead of cutting it.
  fact: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: appSpacing.sm,
  },
  foldHeader: {
    minHeight: 44,
    paddingVertical: appSpacing.micro,
    justifyContent: 'center',
  },
  foldLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  foldTitle: {
    flex: 1,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.callout,
    fontWeight: '600',
  },
  foldSummary: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
  },
  foldTexts: { gap: appSpacing.md, paddingBottom: appSpacing.sm },
  vendorFold: {
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.none,
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: appSpacing.none,
  },
  vendorLine: {
    flex: 1,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  vendorText: {
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  noticeLine: {
    flex: 1,
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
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
  footer: { gap: appSpacing.sm },
  footerRow: { flexDirection: 'row' },
  footerAction: { flex: 1 },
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
