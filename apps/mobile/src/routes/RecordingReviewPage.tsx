import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { useNavigationRegisteredRouteHeading } from '../navigation/NavigationRegisteredRouteHeading';

/** The existing recording title lends its real scroll-hosted band. */
export function RecordingReviewPage({
  heading,
  children,
}: {
  readonly heading: ReactNode;
  readonly children: ReactNode;
}) {
  const hosted = useNavigationRegisteredRouteHeading(heading, {
    enabled: Boolean(heading),
    gap: appSpacing.xl,
  });
  return (
    <View style={[styles.page, hosted && styles.hostedBody]}>
      {hosted ? null : heading}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flexGrow: 1,
    ...pageHeadingStyles.inset,
    paddingBottom: appSpacing.xl,
    gap: appSpacing.xl,
    backgroundColor: appColors.background,
  },
  hostedBody: { paddingTop: 0 },
});
