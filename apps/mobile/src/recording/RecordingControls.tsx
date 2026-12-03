import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { RecordingCaptureLayout } from './RecordingCaptureLayout';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import RecordingLibraryPanel from './RecordingLibraryPanel';
import { recordingLibraryService as defaultRecordingLibraryService } from './recordingLibraryService';
import { formatRecordingDuration } from './recordingTypes';
import { recordingControlStyles } from './RecordingControls.styles';
import RecordingControlsProbe from './RecordingControlsProbe';
import { useRecordingNavigationLeaveState } from './useRecordingNavigationLeaveState';
import RecordingGuidancePanel from './RecordingGuidancePanel';
import RecordingScreenHeader from './RecordingScreenHeader';
import RecordingTranscriptionFeedback from './RecordingTranscriptionFeedback';
import type { RecordingControlsProps } from './recordingControlsProps';

export default function RecordingControls({
  onBack,
  onOpenSavedRecordings,
  stateReady,
  status,
  durationMs,
  amplitude,
  consentAcknowledged,
  onToggleConsent,
  busy,
  onStart,
  onPause,
  onResume,
  onStop,
  lastRecording,
  sourceSaved,
  onRetrySourceSave,
  error,
  syntheticProbeAvailable,
  syntheticProbeReady,
  onPrepareSyntheticProbe,
  onPrepareSyntheticStartFailure,
  onSendInterruption,
  probeError,
  transcriptService,
  automaticTranscription = null,
  onRetryTranscription = () => {},
  recordingLibraryService = defaultRecordingLibraryService,
  playbackService,
  onRecordingSourceDeleted,
}: RecordingControlsProps) {
  const navigationInset = useNavigationContentInset();
  const [newTake, setNewTake] = useState(false);
  // Completed output has its own frame so large text cannot cover the next take's controls.
  useEffect(() => setNewTake(false), [lastRecording]);
  useEffect(() => {
    if (error) setNewTake(false);
  }, [error]);
  const reviewingTake = lastRecording !== null && !newTake;
  const [deletingRecording, setDeletingRecording] = useState(false);
  const [editingTranscript, setEditingTranscript] = useState(false);
  const controlsBusy = busy || deletingRecording;
  // The selected saved-recording detail owns the transcript editor and delete action.
  const showRecordingLibrary = status === 'idle' || status === 'completed';
  // Retry only when the permanent audio file is protected and eligible for device backup.
  const sourceRetryPending =
    lastRecording !== null &&
    !sourceSaved &&
    lastRecording.fileProtection === 'complete' &&
    lastRecording.excludedFromBackup === false;
  const { canLeave, hasSharedNavigation } = useRecordingNavigationLeaveState({
    status,
    stateReady,
    busy: controlsBusy,
    sourceRetryPending,
    stopRecording: onStop,
  });
  const showLocalBack =
    canLeave &&
    (status === 'idle' || status === 'completed') &&
    !hasSharedNavigation;
  const centeredResult = reviewingTake && Boolean(onOpenSavedRecordings);
  const errorNotice = error ? (
    <Text accessibilityRole="alert" style={recordingControlStyles.error}>
      {error}
    </Text>
  ) : null;
  const review = lastRecording ? (
    <>
      <View style={recordingControlStyles.result} testID="recording-result">
        <Text
          accessibilityRole="alert"
          style={[
            recordingControlStyles.status,
            centeredResult && recordingControlStyles.stageText,
          ]}
        >
          {sourceSaved ? t('recording.saved') : t('recording.sourcePending')}
        </Text>
        {/* Keep the source ID for storage and export only; it is not user-facing completion detail. */}
        <Text
          style={centeredResult && recordingControlStyles.stageText}
          testID="recording-saved-duration"
        >
          {t('recording.duration', {
            duration: formatRecordingDuration(lastRecording.durationMs),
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
            {lastRecording.fileProtection}:
            {String(lastRecording.excludedFromBackup)}
          </Text>
        ) : null}
      </View>
      <RecordingTranscriptionFeedback
        snapshot={automaticTranscription}
        onRetry={onRetryTranscription}
      />
      {sourceSaved ? (
        <Button
          title={t('recording.newTake')}
          testID="recording-new-take"
          onPress={() => setNewTake(true)}
        />
      ) : null}
    </>
  ) : null;
  const header = (
    <View style={recordingControlStyles.header}>
      {showLocalBack ? (
        <View style={recordingControlStyles.back}>
          <Button
            accessibilityLabel={navigationText.back.accessibilityLabel}
            onPress={onBack}
            testID="recording-back"
            title={navigationText.back.label}
          />
        </View>
      ) : null}
      <View style={recordingControlStyles.headerTitle}>
        <RecordingScreenHeader
          controlsBusy={controlsBusy}
          onOpenSavedRecordings={onOpenSavedRecordings}
          sourceRetryPending={sourceRetryPending}
          stateReady={stateReady}
          status={status}
        />
      </View>
    </View>
  );
  return (
    // Capture owns the usable route frame; start and stop never depend on page scrolling.
    <View
      style={[recordingControlStyles.container, navigationInset]}
      testID="recording-controls-fullscreen"
    >
      {/* Keep navigation, but give the active transcript editor the capture body’s space. */}
      {reviewingTake || editingTranscript ? (
        header
      ) : (
        <RecordingCaptureLayout
          header={header}
          session={{
            status,
            durationMs,
            amplitude,
            controlsBusy:
              controlsBusy || automaticTranscription?.status === 'running',
            sourceRetryPending,
            consentAcknowledged,
            onStart,
            onPause,
            onResume,
            onStop,
          }}
          secondary={
            <RecordingGuidancePanel
              status={status}
              consentAcknowledged={consentAcknowledged}
              controlsBusy={controlsBusy}
              onToggleConsent={onToggleConsent}
            />
          }
          testID="recording-content-columns"
        />
      )}
      {reviewingTake &&
        (centeredResult ? (
          <ScrollView
            style={recordingControlStyles.stage}
            contentContainerStyle={recordingControlStyles.stageContent}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            testID="recording-result-stage"
          >
            <View style={recordingControlStyles.stageGroup}>
              {review}
              {errorNotice}
            </View>
          </ScrollView>
        ) : (
          review
        ))}
      {showRecordingLibrary && !onOpenSavedRecordings ? (
        // While correcting text, the owning scroll must reveal the editor and Save above the keyboard.
        <ScrollView
          style={recordingControlStyles.review}
          automaticallyAdjustKeyboardInsets={editingTranscript}
          keyboardDismissMode={editingTranscript ? 'none' : 'on-drag'}
          keyboardShouldPersistTaps="handled"
          testID="recording-review-scroll"
        >
          <RecordingLibraryPanel
            actionsDisabled={busy}
            fallbackExportSourceId={
              lastRecording && sourceSaved ? lastRecording.id : null
            }
            onBusyChange={setDeletingRecording}
            onTranscriptEditingChange={setEditingTranscript}
            onSourceDeleted={onRecordingSourceDeleted}
            service={recordingLibraryService}
            transcriptService={transcriptService}
            playbackService={playbackService}
            automaticTranscription={automaticTranscription}
          />
        </ScrollView>
      ) : null}
      {!centeredResult && errorNotice}
      {syntheticProbeAvailable ? (
        <RecordingControlsProbe
          busy={controlsBusy}
          status={status}
          syntheticProbeReady={syntheticProbeReady}
          onPrepareSyntheticProbe={onPrepareSyntheticProbe}
          onPrepareSyntheticStartFailure={onPrepareSyntheticStartFailure}
          onSendInterruption={onSendInterruption}
          probeError={probeError}
        />
      ) : null}
    </View>
  );
}
