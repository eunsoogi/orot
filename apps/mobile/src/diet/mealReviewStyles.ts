import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';

/** Review uses the same heading inset and design tokens as the other Diet routes. */
export const mealReviewStyles = StyleSheet.create({
  container: {
    backgroundColor: appColors.background,
    gap: appSpacing.lg,
    paddingBottom: appSpacing.xxl,
    ...pageHeadingStyles.inset,
  },
  missing: { color: appColors.secondary, fontSize: appFontSizes.body },
});
