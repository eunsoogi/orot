import { StyleSheet } from 'react-native';
import { appSpacing } from './appSpacing';
import { appFontSizes, appFontWeights } from './appTypography';

export const pageHeadingHorizontalInset = appSpacing.xl;

/** Native page title and leading/top gutters shared by the app's tab headers. */
export const pageHeadingStyles = StyleSheet.create({
  inset: {
    paddingHorizontal: pageHeadingHorizontalInset,
    paddingTop: appSpacing.xxl,
  },
  title: { fontSize: appFontSizes.pageTitle, fontWeight: appFontWeights.bold },
});
