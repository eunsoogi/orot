import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { appSpacing } from '../layout/appSpacing';
import { RecordingCaptureLayout } from './RecordingCaptureLayout';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import RecordingLibraryPanel from './RecordingLibraryPanel';
import { recordingLibraryService as defaultRecordingLibraryService } from './recordingLibraryService';
import { recordingControlStyles } from './RecordingControls.styles';
import RecordingControlsProbe from './RecordingControlsProbe';
import { useRecordingNavigationLeaveState } from './useRecordingNavigationLeaveState';
import RecordingGuidancePanel from './RecordingGuidancePanel';
import RecordingScreenHeader from './RecordingScreenHeader';
import { RecordingSavedResult } from './RecordingSavedResult';
import RecordingTranscriptionFeedback from './RecordingTranscriptionFeedback';
import type { RecordingControlsProps } from './recordingControlsProps';

export default function RecordingControls({
  onBack,
  onOpenSavedRecordings,
  stateReady,
  status,
  retryStop,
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
  // Full-lane scrollers sit inside this padded frame; measure the frame itself.
  const [laneWidth, setLaneWidth] = useState(0);
  const edge = useNavigationEdgeVerticalScroll({
    ownerWidth: laneWidth,
    trailingGutter: navigationInset.paddingRight ?? appSpacing.md,
  });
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
    canLeave && showRecordingLibrary && !hasSharedNavigation;
  const centeredResult = reviewingTake && Boolean(onOpenSavedRecordings);
  const errorNotice = error ? (
    <Text accessibilityRole="alert" style={recordingControlStyles.error}>
      {error}
    </Text>
  ) : null;
  const review = lastRecording ? (
    <>
      <RecordingSavedResult
        recording={lastRecording}
        sourceSaved={sourceSaved}
        sourceRetryPending={sourceRetryPending}
        busy={busy}
        centered={centeredResult}
        onRetrySourceSave={onRetrySourceSave}
      />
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
      onLayout={event => setLaneWidth(event.nativeEvent.layout.width)}
      testID="recording-controls-fullscreen"
    >
      {/* Keep navigation, but give the active transcript editor the capture body’s space.
          A centred result scrolls its own title under the top buttons. */}
      {centeredResult ? null : reviewingTake || editingTranscript ? (
        header
      ) : (
        <RecordingCaptureLayout
          header={header}
          session={{
            status,
            retryStop,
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
            retryStop ? (
              <Text
                accessibilityRole="alert"
                style={recordingControlStyles.status}
              >
                {t('recording.closedTakeHint')}
              </Text>
            ) : (
              <RecordingGuidancePanel
                status={status}
                consentAcknowledged={consentAcknowledged}
                controlsBusy={controlsBusy}
                onToggleConsent={onToggleConsent}
              />
            )
          }
          testID="recording-content-columns"
          edge={edge}
        />
      )}
      {reviewingTake &&
        (centeredResult ? (
          <ScrollView
            {...edge.indicatorProps}
            style={[recordingControlStyles.stage, edge.scrollViewStyle]}
            contentContainerStyle={[
              recordingControlStyles.stageContent,
              edge.contentStyle,
            ]}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            testID="recording-result-stage"
          >
            {header}
            <View style={recordingControlStyles.stageBody}>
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
