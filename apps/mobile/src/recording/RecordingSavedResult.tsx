import { View } from 'react-native';
import { t } from '../i18n';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { recordingControlStyles } from './RecordingControls.styles';
import type { RecordingControlsProps } from './recordingControlsProps';
import { formatRecordingDuration } from './recordingTypes';

/** Saved-take status shown after Stop, in the inline review or the centered result stage. */
export function RecordingSavedResult({
  recording,
  sourceSaved,
  sourceRetryPending,
  busy,
  centered,
  onRetrySourceSave,
}: {
  readonly recording: NonNullable<RecordingControlsProps['lastRecording']>;
  readonly sourceSaved: boolean;
  readonly sourceRetryPending: boolean;
  readonly busy: boolean;
  readonly centered: boolean;
  readonly onRetrySourceSave: RecordingControlsProps['onRetrySourceSave'];
}) {
  return (
    <View style={recordingControlStyles.result} testID="recording-result">
      <Text
        accessibilityRole="alert"
        style={[
          recordingControlStyles.status,
          centered && recordingControlStyles.stageText,
        ]}
      >
        {sourceSaved ? t('recording.saved') : t('recording.sourcePending')}
      </Text>
      {/* Keep the source ID for storage and export only; it is not user-facing completion detail. */}
      <Text
        style={centered && recordingControlStyles.stageText}
        testID="recording-saved-duration"
      >
        {t('recording.duration', {
          duration: formatRecordingDuration(recording.durationMs),
        })}
      </Text>
      {sourceRetryPending ? (
        <Button
          disabled={busy}
          onPress={onRetrySourceSave}
          testID="recording-retry-save"
          title={t('recording.retrySave')}
        />
      ) : null}
      {__DEV__ ? (
        <Text testID="recording-file-protection">
          {recording.fileProtection}:{String(recording.excludedFromBackup)}
        </Text>
      ) : null}
    </View>
  );
}
