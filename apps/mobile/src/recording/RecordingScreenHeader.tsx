import { useContext } from 'react';
import { View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { GlassIconButton } from '../layout/GlassIconButton';
import { t } from '../i18n';
import { recordingControlStyles as styles } from './RecordingControls.styles';
import type { RecordingStatus } from './recordingTypes';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import {
  NavigationPinnedRouteHeading,
  useNavigationRegisteredRouteHeading,
} from '../navigation/NavigationRegisteredRouteHeading';
import { appSpacing } from '../layout/appSpacing';
import { RecordingReadingHeaderContext } from './recordingReadingHeaderContext';

/** Keeps the screen title and saved-recording action above the adaptive panels. */
export default function RecordingScreenHeader({
  controlsBusy,
  onOpenSavedRecordings,
  sourceRetryPending,
  stateReady,
  status,
  allowTitleDock = true,
}: {
  readonly controlsBusy: boolean;
  readonly onOpenSavedRecordings?: () => void;
  readonly sourceRetryPending: boolean;
  readonly stateReady: boolean;
  readonly status: RecordingStatus;
  readonly allowTitleDock?: boolean;
}) {
  const label = t('recording.library.title');
  const disabled =
    controlsBusy ||
    (status !== 'idle' && status !== 'completed') ||
    sourceRetryPending ||
    !stateReady;
  const hasDock = useNavigationRouteActions(
    onOpenSavedRecordings
      ? [
          {
            id: 'recording-history',
            label,
            accessibilityLabel: label,
            testID: 'recording-open-saved',
            systemImageName: 'clock.arrow.circlepath',
            disabled,
            onPress: onOpenSavedRecordings,
          },
        ]
      : [],
  );
  const title = (
    <Text
      accessibilityRole="header"
      style={styles.title}
      testID="recording-title"
    >
      {t('recording.title')}
    </Text>
  );
  const scrolling = useContext(RecordingReadingHeaderContext);
  const lend = Boolean(allowTitleDock && hasDock && onOpenSavedRecordings);
  const hosted = useNavigationRegisteredRouteHeading(title, {
    enabled: scrolling && lend,
    gap: appSpacing.lg,
    insets: { paddingTop: 0, paddingHorizontal: 0 },
  });
  if (hosted) return null;
  if (lend && !scrolling)
    return (
      <NavigationPinnedRouteHeading topGutter={appSpacing.md}>
        {title}
      </NavigationPinnedRouteHeading>
    );
  return (
    <View style={styles.headingRow}>
      {title}
      {onOpenSavedRecordings && !hasDock ? (
        <GlassIconButton
          accessibilityLabel={t('recording.library.title')}
          accessibilityRole="button"
          disabled={
            controlsBusy ||
            (status !== 'idle' && status !== 'completed') ||
            sourceRetryPending ||
            !stateReady
          }
          onPress={onOpenSavedRecordings}
          style={styles.history}
          testID="recording-open-saved"
          symbolName="clock.arrow.circlepath"
        />
      ) : null}
    </View>
  );
}
