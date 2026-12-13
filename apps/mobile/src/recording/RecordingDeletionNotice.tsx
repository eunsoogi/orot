import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { recordingLibraryStyles } from './RecordingLibraryPanel.styles';
import type { RecordingDeleteNotice } from './recordingLibraryPanelHelpers';

type RecordingDeletionNoticeProps = {
  readonly notice: RecordingDeleteNotice;
};

/** Distinguishes an uncommitted source failure from media cleanup queued after a committed source cascade. */
export default function RecordingDeletionNotice({
  notice,
}: RecordingDeletionNoticeProps) {
  if (!notice) return null;
  const error = notice !== 'cleanup-pending';
  return (
    <Text
      accessibilityRole="alert"
      style={recordingLibraryStyles.error}
      testID={
        error ? 'recording-delete-error' : 'recording-delete-cleanup-pending'
      }
    >
      {t(error ? notice : 'recording.library.cleanupPending')}
    </Text>
  );
}
