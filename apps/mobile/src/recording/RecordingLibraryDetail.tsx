import { View } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { formatRecordedAt } from './formatRecordedAt';
import { recordingLibraryStyles as styles } from './RecordingLibraryPanel.styles';
import { useRouteRecordingPlayback } from './useRouteRecordingPlayback';
import RecordingPlaybackControls from './RecordingPlaybackControls';
import type { RecordingLibrarySummary } from './recordingLibraryService';
import type { RecordingPlaybackService } from './recordingTypes';

interface RecordingLibraryDetailProps {
  readonly summary: RecordingLibrarySummary;
  readonly disabled: boolean;
  readonly playbackService: RecordingPlaybackService;
  readonly autoPlay?: boolean;
  readonly onAutoPlayConsumed?: () => void;
  readonly onClose: () => void;
  readonly onDelete: () => void;
}

/** Keeps source actions distinct, with deletion visually destructive and caller-owned. */
export default function RecordingLibraryDetail({
  summary,
  disabled,
  playbackService,
  autoPlay = false,
  onAutoPlayConsumed,
  onClose,
  onDelete,
}: RecordingLibraryDetailProps) {
  const { source } = summary;
  const playback = useRouteRecordingPlayback(playbackService, source.id, true);
  return (
    <View style={styles.detail} testID="recording-detail">
      <Text
        accessibilityRole="header"
        style={styles.title}
        testID="recording-detail-title"
      >
        {source.title ?? t('recording.library.untitled')}
      </Text>
      <Text style={styles.detailMetadata} testID="recording-detail-date">
        {formatRecordedAt(source.recordedAt)}
      </Text>
      {/* A new source gets fresh pending state so its autoplay cannot be blocked by the prior recording. */}
      <RecordingPlaybackControls
        key={source.id}
        durationMs={summary.durationMs}
        playbackService={playback}
        recordingId={source.id}
        autoPlay={autoPlay}
        onAutoPlayConsumed={onAutoPlayConsumed}
      />
      <View style={styles.actions}>
        <AppButton
          size="compact"
          disabled={disabled}
          onPress={onClose}
          testID="recording-detail-close"
          title={t('recording.library.closeDetails')}
          variant="cancel"
        />
        <AppButton
          size="compact"
          disabled={disabled}
          onPress={onDelete}
          testID="recording-detail-delete"
          title={t('recording.library.delete')}
          variant="destructive"
        />
      </View>
    </View>
  );
}
