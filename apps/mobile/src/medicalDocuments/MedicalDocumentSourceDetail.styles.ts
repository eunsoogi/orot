import { StyleSheet } from 'react-native';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

/** Retain the existing saved source panel and title spacing across route hosting. */
export const styles = StyleSheet.create({
  panel: { minWidth: 0, minHeight: 0, backgroundColor: appColors.background },
  summaryContent: {
    flexGrow: 1,
    gap: appSpacing.lg,
    ...pageHeadingStyles.inset,
    paddingBottom: appSpacing.xxl,
  },
  // Keep the original primary title gutter in the registered header.
  hostedHeadingBody: { paddingTop: 0 },
  evidenceContent: {
    flexGrow: 1,
    gap: appSpacing.lg,
    paddingHorizontal: appSpacing.xl,
    paddingTop: appSpacing.xxl,
    paddingBottom: appSpacing.xxl,
  },
  backButton: {
    alignSelf: 'flex-start',
    borderColor: appColors.border,
    borderRadius: appRadii.md,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: appSpacing.cozy,
  },
  backText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.body,
    fontWeight: '600',
  },
  detailStatus: {
    color: appColors.secondary,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
  ingestedAt: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  excerpt: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.lg,
    borderWidth: 0,
    gap: appSpacing.compact,
    padding: appSpacing.lg,
  },
  locator: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    fontWeight: '600',
  },
  text: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
  },
});
