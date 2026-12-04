import { loadRecentMaterial } from '../generatedReports/recentMaterialReader';
import { subscribeRecentSourceSaved } from '../storage/recentSourceEvents';
import { subscribeRecentMaterialChanges } from '../storage/agentMemoryVisibilityEvents';
import type { RecordsRecentSourcesProps } from './RecordsRecentSources';
import { groupRecentRecords } from './RecordsRecentTimeline';
import { loadRecentSourceMaterial } from './recentSourceReader';
import { bindRecentRecordOpen } from './openRecentRecord';
import { useRecentRecordEntries } from './useRecentRecordEntries';
import { useRecentSavedMaterial } from './useRecentSavedMaterial';
import { useRecordsRecentRefresh } from './useRecordsRecentRefresh';
import {
  describeRecentFeed,
  recentStreamHasError,
} from './recentFeedPresentation';
export function useRecordsRecentFeed(props: RecordsRecentSourcesProps) {
  const {
    active = true,
    ownership,
    tabAuthority,
    pagedAudio = false,
    pagedDocuments = false,
    recordingState,
    documentsState,
    documentsError,
    onRetryRecordings,
    onRetryDocuments,
    onOpenReport,
  } = props;
  // The mounted cursor survives navigation and OS notifications. Repository
  // reads and committed changes determine when its rows need replacing.
  const reports = useRecentSavedMaterial(
    active,
    ownership,
    loadRecentMaterial,
    true,
    Boolean(onOpenReport),
    tabAuthority,
    subscribeRecentMaterialChanges,
    false,
    undefined,
    undefined,
    true,
  );
  const media = useRecentSavedMaterial(
    active,
    ownership,
    loadRecentSourceMaterial,
    true,
    pagedAudio || pagedDocuments,
    tabAuthority,
    subscribeRecentSourceSaved,
    false,
    undefined,
    undefined,
    true,
  );
  const records = useRecentRecordEntries(props, media.rows, reports.rows);
  const streams = [
    ...(onOpenReport ? [reports] : []),
    ...(pagedAudio || pagedDocuments ? [media] : []),
  ];
  const { refresh, refreshInFlight, retryRefresh } = useRecordsRecentRefresh(
    streams,
    reports.isRouteCurrent,
    () => {},
  );
  const legacyRecordingState = pagedAudio ? 'ready' : recordingState;
  const legacyDocumentState = pagedDocuments ? 'ready' : documentsState;
  const { certified, loadErrors } = describeRecentFeed(records, {
    reports: onOpenReport ? reports : undefined,
    media: pagedAudio || pagedDocuments ? media : undefined,
    legacyRecordingFailed: legacyRecordingState === 'failed',
    legacyDocumentFailed: legacyDocumentState === 'failed',
    documentsError,
  });
  const groups = groupRecentRecords(certified, new Date(), 5);
  function retrySources() {
    if (!reports.isRouteCurrent() || refreshInFlight.current) return;
    if (retryRefresh.current) {
      refresh();
      return;
    }
    for (const stream of streams) {
      if (recentStreamHasError(stream.state)) stream.loadMore();
    }
    if (legacyRecordingState === 'failed') onRetryRecordings();
    if (legacyDocumentState === 'failed') onRetryDocuments();
  }
  return {
    records: certified,
    groups,
    retrySources,
    openRecord: bindRecentRecordOpen(props, reports, media),
    isLoading: [
      legacyRecordingState,
      legacyDocumentState,
      ...streams.map(stream => stream.state),
    ].some(state => state === 'loading' || state === 'idle'),
    loadErrors,
  };
}
