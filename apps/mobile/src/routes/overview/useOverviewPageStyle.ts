import { useContext } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { pageHeadingHorizontalInset } from '../../layout/pageHeadingPresentation';
import { NavigationRootLayoutContext } from '../../navigation/navigationRootLayout';

/** Keep the dashboard and its change cards aligned inside the shell's usable lane. */
export function useOverviewPageStyle() {
  const layout = useContext(NavigationRootLayoutContext);
  const { width } = useWindowDimensions();
  return layout.placement === 'right' || width >= 630
    ? styles.wide
    : styles.compact;
}

const styles = StyleSheet.create({
  compact: {
    backgroundColor: appColors.background,
    paddingHorizontal: pageHeadingHorizontalInset,
  },
  wide: {
    backgroundColor: appColors.background,
    paddingHorizontal: appSpacing.xxl,
  },
});
