import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes } from '../layout/appTypography';

/** Filled groups match account settings; labels stay visible while the secret remains masked. */
export const apiKeyPanelStyles = StyleSheet.create({
  section: { gap: appSpacing.md },
  panel: {
    gap: appSpacing.xl,
    padding: appSpacing.lg,
    borderRadius: appRadii.xl,
    backgroundColor: appColors.surface,
  },
  field: { gap: appSpacing.sm },
  label: {
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
    color: appColors.text,
  },
  input: {
    minHeight: 52,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.cozy,
    fontSize: appFontSizes.body,
    color: appColors.text,
    backgroundColor: appColors.background,
    borderRadius: appRadii.control,
  },
  guidance: { gap: appSpacing.sm, paddingHorizontal: appSpacing.md },
});
