import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

export const mealDetailStyles = StyleSheet.create({
  container: {
    backgroundColor: appColors.background,
    gap: appSpacing.xxl,
    paddingBottom: appSpacing.xxxl,
    ...pageHeadingStyles.inset,
  },
  // The shared heading host already owns the original title inset.
  hostedHeadingBody: { paddingTop: 0 },
  missing: { color: appColors.secondary, fontSize: appFontSizes.body },
  skeleton: {
    aspectRatio: 4 / 3,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
  },
});
