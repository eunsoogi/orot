import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

/** Shared layout for the visit record panel and its inline editor. */
export const styles = StyleSheet.create({
  panel: { padding: appSpacing.xl, gap: appSpacing.md },
  // Overview owns the outer gutter; the embedded checklist shares one semantic surface.
  embeddedPanel: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.xl,
    padding: appSpacing.lg,
    gap: 0,
  },
  embeddedHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.md,
    paddingBottom: appSpacing.cozy,
  },
  embeddedIcon: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: appRadii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.primarySoft,
  },
  embeddedHeading: { flex: 1, minWidth: 0, gap: appSpacing.xs },
  embeddedInstructions: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  embeddedRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: appColors.border,
    paddingTop: appSpacing.md,
    paddingBottom: appSpacing.xs,
    gap: appSpacing.xs,
  },
  embeddedQuestion: {
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
  },
  trailingAction: { alignSelf: 'flex-end', maxWidth: '100%' },
  title: { fontSize: appFontSizes.title3, fontWeight: '700' },
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.lg,
    padding: appSpacing.lg,
    gap: appSpacing.compact,
  },
  confirmationButton: { alignSelf: 'flex-start' },
  // Keep enlarged Korean status labels inside the card instead of widening the row.
  confirmedStatus: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
    borderRadius: appRadii.md,
    borderWidth: 1,
    borderColor: appColors.border,
    backgroundColor: appColors.primarySoft,
  },
  confirmedStatusText: {
    color: appColors.primaryText,
    fontWeight: '600',
    flexShrink: 1,
  },
  confirmationStatus: { color: appColors.secondary },
  editor: { gap: appSpacing.sm },
  input: {
    minHeight: 80,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: appRadii.sm,
    padding: appSpacing.compact,
    color: appColors.text,
  },
});
