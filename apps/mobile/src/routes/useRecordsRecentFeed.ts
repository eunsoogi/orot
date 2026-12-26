import { loadRecentMaterial } from '../generatedReports/recentMaterialReader';
import { subscribeRecentSourceSaved } from '../storage/recentSourceEvents';
import { subscribeRecentMaterialChanges } from '../storage/agentMemoryVisibilityEvents';
import type { RecordsRecentSourcesProps } from './RecordsRecentSources';
import { useRecentVisibleMerge } from './useRecentVisibleMerge';
import { groupRecentRecords } from './RecordsRecentTimeline';
import {
  loadRecentRecordsMedia,
  useRecentStoppedDeletions,
} from './recentStoppedDeletions';
import { bindRecentRecordOpen } from './openRecentRecord';
import { useRecentRecordEntries } from './useRecentRecordEntries';
import { useRecentSavedMaterial } from './useRecentSavedMaterial';
import { useNavigationRouteRefresh } from '../navigation/navigationRouteRefresh';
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
    loadRecentRecordsMedia,
    true,
    pagedAudio || pagedDocuments,
    tabAuthority,
    subscribeRecentSourceSaved,
    false,
    undefined,
    undefined,
    true,
  );
  useRecentStoppedDeletions(media.rows);
  const records = useRecentRecordEntries(props, media.rows, reports.rows);
  const streams = [
    ...(onOpenReport ? [reports] : []),
    ...(pagedAudio || pagedDocuments ? [media] : []),
  ];
  const { certified, preview, partial, loadErrors } = describeRecentFeed(
    records,
    {
      reports: onOpenReport ? reports : undefined,
      media: pagedAudio || pagedDocuments ? media : undefined,
      legacyRecordingFailed: !pagedAudio && recordingState === 'failed',
      legacyDocumentFailed: !pagedDocuments && documentsState === 'failed',
      documentsError,
    },
  );
  const { visible, reset } = useRecentVisibleMerge(records, certified, preview);
  const { refresh, handleRefreshRetry } = useRecordsRecentRefresh(
    streams,
    reports.isRouteCurrent,
    reset,
    ownership,
  );
  useNavigationRouteRefresh(active && streams.length > 0, refresh);
  const legacyRecordingState = pagedAudio ? 'ready' : recordingState;
  const legacyDocumentState = pagedDocuments ? 'ready' : documentsState;
  const groups = groupRecentRecords(visible, new Date(), null);
  function retrySources() {
    if (handleRefreshRetry()) return;
    for (const stream of streams) {
      if (stream.state === 'failed') stream.retryFailedPage();
      else if (recentStreamHasError(stream.state)) stream.loadMore();
    }
    if (legacyRecordingState === 'failed') onRetryRecordings();
    if (legacyDocumentState === 'failed') onRetryDocuments();
  }
  return {
    records: visible,
    provisional: preview.length > 0,
    uncoveredRetained:
      preview.length === 0 && visible.some(row => !certified.includes(row)),
    partial,
    retryableRetainedFailure: streams.some(
      stream =>
        stream.failedPage !== undefined &&
        (stream.rows.length > 0 ||
          (stream.failedPage === 'first' && !stream.more)),
    ),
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
