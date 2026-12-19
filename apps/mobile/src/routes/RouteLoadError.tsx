import { StyleSheet, View } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { t } from '../i18n';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { useNavigationRegisteredRouteHeading } from '../navigation/NavigationRegisteredRouteHeading';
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
      <RouteLoadErrorBody
        title={title}
        message={message}
        fallback={hasDock ? undefined : onRetry}
      />
    </NavigationRouteScrollView>
  );
}

const readingWidth = 640;

/** The scroll host already carries the title inset; Retry keeps its route owner. */
function RouteLoadErrorBody({
  title,
  message,
  fallback,
}: {
  readonly title: string;
  readonly message: string;
  readonly fallback?: () => void | Promise<unknown>;
}) {
  const heading = (
    <PageHeading testID="route-load-error-title">{title}</PageHeading>
  );
  const hosted = useNavigationRegisteredRouteHeading(heading, {
    gap: appSpacing.md,
    maxWidth: readingWidth,
  });
  return (
    <View
      style={[styles.container, hosted && styles.hostedBody]}
      testID="route-load-error-content"
    >
      {hosted ? null : heading}
      <Text accessibilityRole="alert">{message}</Text>
      {fallback ? (
        <AppButton
          onPress={fallback}
          testID="route-load-retry"
          title={t('appointments.retry')}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  hostedBody: { paddingTop: 0 },
  // The scroll view owns changing safe-area and rail insets; this cap only limits long reading lines.
  container: {
    alignSelf: 'center',
    flexGrow: 1,
    gap: appSpacing.md,
    maxWidth: readingWidth,
    ...pageHeadingStyles.inset,
    paddingBottom: appSpacing.xxl,
    width: '100%',
  },
});
