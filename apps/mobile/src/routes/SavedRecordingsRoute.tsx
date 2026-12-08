import { subscribeRecordingTitleCommitted } from '../recording/recordingTitleCommit';
import { useRecordingSelection } from '../recording/RecordingSelectionContext';
import type { NavigationRouteActions } from '../navigation/NavigationRouteAdapter';
import type { AppNavigationRoute } from './appNavigationRoute';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import RecordingLibraryPanel from '../recording/RecordingLibraryPanel';
import { recordingLibraryService } from '../recording/recordingLibraryService';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { appColors } from '../layout/appColors';
import { AppText } from '../layout/AppText';
import { materialLibraryStyles } from '../layout/MaterialLibraryRows';
import { useSavedRecordingShare } from '../recording/useSavedRecordingShare';
import { useAutomaticRecordingTranscription } from '../recording/useAutomaticRecordingTranscription';
import { transcriptEvidenceService } from '../transcription/transcriptEvidenceService';
import type { RecordingLibraryService } from '../recording/recordingLibraryService';
import { appSpacing } from '../layout/appSpacing';

/** Keeps the saved library in its own route while preserving deletion's leave guard. */
export function SavedRecordingsRoute({
  actions,
  libraryService = recordingLibraryService,
}: {
  readonly actions: NavigationRouteActions<AppNavigationRoute>;
  readonly libraryService?: RecordingLibraryService;
}) {
  const { select } = useRecordingSelection();
  const [busy, setBusy] = useState(false);
  const [titleRevision, setTitleRevision] = useState(0);
  const pendingTitleChange = useRef(false);
  const ownership = actions.ownership;
  const share = useSavedRecordingShare(ownership);
  const operating = busy || share.busy;
  useEffect(() => {
    // A covered list can accept an invalidation without starting an offscreen read.
    const reconcile = () => {
      if (!pendingTitleChange.current || ownership?.isCurrent() === false)
        return;
      pendingTitleChange.current = false;
      setTitleRevision(value => value + 1);
    };
    const releaseTitle = subscribeRecordingTitleCommitted(() => {
      pendingTitleChange.current = true;
      reconcile();
    });
    const releaseRoute = ownership?.subscribe(reconcile);
    return () => {
      releaseTitle();
      releaseRoute?.();
    };
  }, [ownership]);
  const transcription = useAutomaticRecordingTranscription(
    transcriptEvidenceService,
  );
  useNavigationLeaveStateRegistration({
    canLeave: !operating,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: operating,
    revision: Number(operating),
    inputRevision: 0,
  });
  return (
    <NavigationRouteScrollView>
      <View style={styles.container}>
        <RecordingLibraryPanel
          observeDetailDeletion
          onNewRecording={() => actions.push('recording')}
          automaticTranscription={transcription.state}
          onSourceDeleted={transcription.cancel}
          service={libraryService}
          refreshKey={String(titleRevision)}
          onBusyChange={setBusy}
          actionsDisabled={share.busy}
          onShareRecording={share.share}
          onOpenRecording={(summary, autoPlay) => {
            select({ summary, autoPlay });
            actions.push('recording-review');
          }}
        />
        {share.error ? (
          <AppText
            accessibilityRole="alert"
            style={[materialLibraryStyles.screen, styles.shareError]}
          >
            {share.error}
          </AppText>
        ) : null}
      </View>
    </NavigationRouteScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    backgroundColor: appColors.background,
    paddingBottom: appSpacing.xl,
  },
  shareError: { color: appColors.danger, paddingTop: appSpacing.md },
});
