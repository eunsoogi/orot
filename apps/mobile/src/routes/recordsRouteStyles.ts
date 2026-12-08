import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { hubSpacing } from '../layout/hubSpacing';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { NAVIGATION_CONTENT_GAP } from '../navigation/navigationLayout';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appSpacing } from '../layout/appSpacing';

export const recordsRouteStyles = StyleSheet.create({
  transition: { flexGrow: 1, minWidth: 0 },
  container: {
    flexGrow: 1,
    minWidth: 0,
    backgroundColor: appColors.background,
  },
  page: {
    gap: appSpacing.xxl,
    ...pageHeadingStyles.inset,
    // The route scroller already supplies the shared readable gap above navigation.
    paddingBottom: hubSpacing.bottom - NAVIGATION_CONTENT_GAP,
  },
  primaryPanel: { minWidth: 0, gap: hubSpacing.item },
  status: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
});
