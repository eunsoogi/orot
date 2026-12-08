import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Keep the standalone Memory reading layout separate from the editable History list detail. */
export const manualHistoryEntryDetailsStyles = StyleSheet.create({
  container: {
    backgroundColor: appColors.surface,
    borderTopColor: appColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: appSpacing.lg,
    paddingTop: appSpacing.lg,
  },
  reading: { gap: appSpacing.md, minWidth: 0 },
  standardFacts: { gap: appSpacing.lg },
  readingFacts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: appSpacing.lg,
    rowGap: appSpacing.xs,
  },
  readingBody: {
    color: appColors.text,
    fontSize: appFontSizes.title3,
    lineHeight: appLineHeights.sectionLarge,
  },
  readingMetadata: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  readingVersion: { gap: appSpacing.tight, paddingVertical: appSpacing.tight },
  standardActions: { gap: appSpacing.lg },
  readingActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
    alignItems: 'center',
  },
  // The existing scroll owner renders a quiet inline prompt, not a nested warning card.
  readingConfirmation: { flexBasis: '100%', gap: appSpacing.sm },
  readingDestructive: { borderWidth: 0 },
  confirmationPrompt: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
  },
  confirmationActions: { gap: appSpacing.sm },
  sectionTitle: {
    color: appColors.text,
    fontSize: appFontSizes.title3,
    fontWeight: '600',
  },
  entryTitle: {
    color: appColors.text,
    fontSize: appFontSizes.title3,
    fontWeight: '600',
  },
  history: { gap: appSpacing.sm, paddingTop: appSpacing.sm },
  version: {
    borderLeftColor: appColors.border,
    borderLeftWidth: 2,
    gap: appSpacing.tight,
    paddingLeft: appSpacing.compact,
  },
  confirmation: {
    backgroundColor: appColors.warningSurface,
    borderRadius: appRadii.sm,
    gap: appSpacing.sm,
    padding: appSpacing.md,
  },
});
