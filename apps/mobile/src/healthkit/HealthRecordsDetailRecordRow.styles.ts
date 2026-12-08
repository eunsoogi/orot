import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

export const styles = StyleSheet.create({
  record: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.control,
    // Filled surfaces group saved records; controls and state boundaries stay separate.
    borderWidth: 0,
    gap: appSpacing.sm,
    padding: appSpacing.cozy,
  },
  pressureColumns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
  },
  // A single column gives enlarged numbers and their units the full card width.
  compactColumns: { flexDirection: 'column', alignItems: 'stretch' },
  dateColumn: { flex: 1.3, gap: appSpacing.tight },
  compactDate: { flex: 0 },
  dateTitle: {
    color: appColors.text,
    fontSize: appFontSizes.subhead,
    fontWeight: '700',
  },
  pressureValue: {
    flex: 1,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: appColors.border,
    paddingLeft: appSpacing.md,
  },
  compactPressureValue: {
    borderLeftWidth: 0,
    borderTopColor: appColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingLeft: 0,
    paddingTop: appSpacing.md,
  },
  pressureValueCopy: { gap: appSpacing.tight },
  amount: {
    color: appColors.text,
    fontSize: appFontSizes.heading,
    fontWeight: '700',
  },
  unit: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    fontWeight: '500',
  },
  detailValue: {
    color: appColors.text,
    fontSize: appFontSizes.title3,
    fontWeight: '600',
  },
  concept: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '700',
  },
  date: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  source: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    marginTop: appSpacing.tight,
  },
  sourceNote: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    marginTop: appSpacing.xs,
  },
  partial: { color: appColors.secondary, fontSize: appFontSizes.caption },
});
