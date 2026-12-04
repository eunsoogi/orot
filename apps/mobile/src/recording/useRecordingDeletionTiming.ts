import { useContext, useEffect, useRef } from 'react';
import {
  markRecordingDeletionTiming,
  RecordingDeletionTimingContext,
  withRecordingDeletionTiming,
} from './recordingDeletionTiming';
import { processRecordingDeletionProbe } from './processRecordingDeletionProbe';
import type { RecordingLibraryService } from './recordingLibraryServiceTypes';
import type { RecordingLibrarySummary } from './recordingLibraryServiceTypes';

/** Connects the opt-in measurement harness to committed progress and list updates. */
export function useRecordingDeletionTiming(
  recordings: readonly RecordingLibrarySummary[],
  deletionBusy: boolean,
) {
  const probe =
    useContext(RecordingDeletionTimingContext) ??
    processRecordingDeletionProbe();
  const observedBusy = useRef(false);
  // Effects observe committed React state; neither event is a native pixel timestamp.
  useEffect(() => {
    if (!probe) {
      observedBusy.current = false;
    } else if (deletionBusy) {
      observedBusy.current = true;
      markRecordingDeletionTiming(probe, 'busy-committed');
    } else if (observedBusy.current) {
      observedBusy.current = false;
      markRecordingDeletionTiming(probe, 'busy-settled');
    }
  }, [deletionBusy, probe]);
  const pendingRemovedSource = useRef<string | null>(null);

  useEffect(() => {
    const sourceId = pendingRemovedSource.current;
    if (
      sourceId === null ||
      recordings.some(item => item.source.id === sourceId)
    )
      return;
    pendingRemovedSource.current = null;
    // A concurrent refresh only qualifies once the target is absent from the committed rows.
    markRecordingDeletionTiming(probe ?? undefined, 'list-refresh');
  }, [recordings, probe]);

  return {
    markConfirmationTap: () =>
      markRecordingDeletionTiming(probe ?? undefined, 'confirmation-tap'),
    markProgressPresented: probe
      ? () => markRecordingDeletionTiming(probe, 'progress-presented')
      : undefined,
    markListRefreshPending: (sourceId: string) => {
      if (probe) pendingRemovedSource.current = sourceId;
    },
    markListSummaryRefresh: () =>
      markRecordingDeletionTiming(probe ?? undefined, 'list-summary-refresh'),
    readListSummaries: <T>(operation: () => Promise<T>) =>
      probe
        ? withRecordingDeletionTiming(probe, 'list-summary-read', operation)
        : operation(),
    deleteRecording: (
      service: RecordingLibraryService,
      sourceId: string,
      onCommitted: () => void,
    ) => {
      if (service.deleteRecordingWithCommit)
        return service.deleteRecordingWithCommit(sourceId, onCommitted, probe);
      return probe
        ? service.deleteRecording(sourceId, probe)
        : service.deleteRecording(sourceId);
    },
  };
}
