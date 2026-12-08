import { StyleSheet, View } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { t } from '../i18n';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import { appSpacing } from '../layout/appSpacing';

/** Keeps route-opening errors readable and retryable inside the current usable route area.
 * The error replaces the whole page, so it keeps the Settings page title and gutter. */
export function RouteLoadError({
  title,
  message,
  onRetry,
}: {
  readonly title: string;
  readonly message: string;
  readonly onRetry: () => void | Promise<unknown>;
}) {
  const label = t('appointments.retry');
  const hasDock = useNavigationRouteActions([
    {
      id: 'retry-route-load',
      label,
      accessibilityLabel: label,
      testID: 'route-load-retry',
      systemImageName: 'arrow.clockwise',
      onPress: onRetry,
    },
  ]);
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  return (
    <NavigationRouteScrollView>
      <View style={styles.container} testID="route-load-error-content">
        <PageHeading testID="route-load-error-title">{title}</PageHeading>
        <Text accessibilityRole="alert">{message}</Text>
        {!hasDock ? (
          <AppButton
            onPress={onRetry}
            testID="route-load-retry"
            title={t('appointments.retry')}
          />
        ) : null}
      </View>
    </NavigationRouteScrollView>
  );
}

const styles = StyleSheet.create({
  // The scroll view owns changing safe-area and rail insets; this cap only limits long reading lines.
  container: {
    alignSelf: 'center',
    flexGrow: 1,
    gap: appSpacing.md,
    maxWidth: 640,
    ...pageHeadingStyles.inset,
    paddingBottom: appSpacing.xxl,
    width: '100%',
  },
});
