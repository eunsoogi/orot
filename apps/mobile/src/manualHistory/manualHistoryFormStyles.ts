import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** Fields and actions use dynamic semantic colors in the same growing page flow. */
export const styles = StyleSheet.create({
  form: {
    alignSelf: 'stretch',
    backgroundColor: appColors.surface,
    borderRadius: appRadii.xl,
    gap: appSpacing.lg,
    padding: appSpacing.xl,
    width: '100%',
  },
  field: { gap: appSpacing.sm },
  sectionTitle: {
    color: appColors.text,
    fontSize: appFontSizes.sectionLarge,
    fontWeight: '600',
  },
  fieldLabel: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '600',
  },
  input: {
    backgroundColor: appColors.surface,
    color: appColors.text,
    borderColor: appColors.border,
    borderRadius: appRadii.md,
    borderWidth: 1,
    minHeight: 48,
    padding: appSpacing.md,
    fontSize: appFontSizes.body,
  },
  detailsInput: { textAlignVertical: 'top' },
  error: { color: appColors.danger },
});
