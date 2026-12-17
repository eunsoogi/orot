import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';

export const dietHomeStyles = StyleSheet.create({
  container: {
    backgroundColor: appColors.background,
    gap: appSpacing.xl,
    paddingBottom: appSpacing.xxl,
    ...pageHeadingStyles.inset,
  },
  floatingBody: { paddingTop: appSpacing.xl },
  skeleton: {
    aspectRatio: 4 / 3,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
  },
  error: {
    backgroundColor: appColors.dangerSurface,
    borderRadius: appRadii.control,
    gap: appSpacing.compact,
    padding: appSpacing.lg,
  },
  errorText: { color: appColors.danger, fontSize: appFontSizes.callout },
  empty: {
    alignItems: 'center',
    gap: appSpacing.lg,
    paddingVertical: appSpacing.xxxl,
  },
  emptyText: {
    color: appColors.secondary,
    fontSize: appFontSizes.body,
    textAlign: 'center',
  },
});
