import { View } from 'react-native';
import { PageTitleText } from '../layout/PageTitleText';
import { GlassIconButton } from '../layout/GlassIconButton';
import { t } from '../i18n';
import {
  recordingControlStyles as styles,
  recordingTitleTop,
} from './RecordingControls.styles';
import type { RecordingStatus } from './recordingTypes';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';

/** Keeps the screen title and saved-recording action above the adaptive panels. */
export default function RecordingScreenHeader({
  controlsBusy,
  onOpenSavedRecordings,
  sourceRetryPending,
  stateReady,
  status,
}: {
  readonly controlsBusy: boolean;
  readonly onOpenSavedRecordings?: () => void;
  readonly sourceRetryPending: boolean;
  readonly stateReady: boolean;
  readonly status: RecordingStatus;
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
  return (
    <View style={styles.headingRow}>
      <PageTitleText
        restTop={recordingTitleTop}
        style={styles.title}
        testID="recording-title"
      >
        {t('recording.title')}
      </PageTitleText>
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
