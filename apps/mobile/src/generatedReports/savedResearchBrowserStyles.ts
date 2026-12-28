import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** Shared styles for the saved research records list and detail surfaces. */
export const savedResearchBrowserStyles = StyleSheet.create({
  container: { padding: appSpacing.lg, gap: appSpacing.md },
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: appColors.border,
    padding: appSpacing.md,
    gap: appSpacing.xs,
  },
  detailBody: { gap: appSpacing.sm },
  title: { fontSize: appFontSizes.body, fontWeight: '600' },
  meta: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  rowActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
    marginTop: appSpacing.xs,
  },
});
