import { AppState } from 'react-native';
import { useLayoutEffect } from 'react';
import { loadRecentMaterial } from '../generatedReports/recentMaterialReader';
import { subscribeAgentMemoryVisibility } from '../storage/agentMemoryVisibilityEvents';
import { subscribeRecentSourceSaved } from '../storage/recentSourceEvents';
import type { RecordsRecentSourcesProps } from './RecordsRecentSources';
import {
  groupRecentRecords,
  type RecentRecordEntry,
} from './RecordsRecentTimeline';
import { loadRecentSourceMaterial } from './recentSourceReader';
import { bindRecentRecordOpen } from './openRecentRecord';
import {
  resolveMountedRecentPaint,
  useMountedRecentRoutePaint,
} from './useMountedRecentRoutePaint';
import {
  useScopedRecentMaterial,
  useScopedRecentReadActivity,
} from './useScopedRecentMaterial';
import { useSettledRecentPaint } from './useSettledRecentPaint';
import { useRecentRecordEntries } from './useRecentRecordEntries';
import { useRecentSavedMaterial } from './useRecentSavedMaterial';
import { useRecordsRecentRefresh } from './useRecordsRecentRefresh';
import {
  describeRecentFeed,
  recentStreamHasError,
} from './recentFeedPresentation';
type RecentPaint = {
  records: readonly RecentRecordEntry[];
  groups: ReturnType<typeof groupRecentRecords>;
};
export function useRecordsRecentFeed(
  props: RecordsRecentSourcesProps,
  shield?: Readonly<{
    available: boolean;
    bound: boolean;
    nativeReturnGeneration?: number;
  }>,
) {
  const {
    active = true,
    ownership,
    tabAuthority,
    recentMaterialReadyLease,
    retainedPaintOwner,
    pagedAudio = false,
    pagedDocuments = false,
    recordingState,
    documentsState,
    documentsError,
    onRetryRecordings,
    onRetryDocuments,
    onOpenReport,
  } = props;
  const presentationEligible =
    active && pagedAudio && pagedDocuments && Boolean(onOpenReport);
  const warmEligible =
    (presentationEligible && !!recentMaterialReadyLease) ||
    (!!retainedPaintOwner && pagedAudio && pagedDocuments && !!onOpenReport);
  const mounted = useMountedRecentRoutePaint<RecentPaint>(
    presentationEligible && shield?.bound === true,
    ownership,
    tabAuthority,
    recentMaterialReadyLease?.database,
  );
  const painted = useSettledRecentPaint<RecentPaint>(
    warmEligible,
    ownership,
    tabAuthority,
    retainedPaintOwner,
    recentMaterialReadyLease,
    active,
    mounted.clear,
    shield?.nativeReturnGeneration,
  );
  const clearMountedPaint = mounted.clear;
  const clearSettledPaint = painted.rejectWarm;
  useLayoutEffect(() => {
    if (!retainedPaintOwner) return;
    const invalidatePaint = () => {
      clearMountedPaint();
      clearSettledPaint();
    };
    // Committed source changes must reach held paint even while the Records
    // read lease is retired. The listener owns no query or row action.
    const stopMemory = subscribeAgentMemoryVisibility(
      retainedPaintOwner.database,
      retainedPaintOwner.isCurrent,
      invalidatePaint,
    );
    const stopMedia = subscribeRecentSourceSaved(invalidatePaint);
    return () => {
      stopMemory();
      stopMedia();
    };
  }, [clearMountedPaint, clearSettledPaint, retainedPaintOwner]);
  const scopedMaterial = useScopedRecentMaterial(
    recentMaterialReadyLease,
    retainedPaintOwner,
  );
  const { ownershipReady, readsActive } = useScopedRecentReadActivity(
    active,
    presentationEligible,
    recentMaterialReadyLease,
  );
  const paintPort = (publish: typeof painted.publishMedia) =>
    warmEligible
      ? {
          blocked: painted.blocked,
          publish,
          awaitWriterSettlement: true,
          ...(retainedPaintOwner &&
            (!recentMaterialReadyLease ||
              retainedPaintOwner.database ===
                recentMaterialReadyLease.database) && {
              settledOwner: retainedPaintOwner.isCurrent,
            }),
        }
      : undefined;
  const reports = useRecentSavedMaterial(
    readsActive,
    ownership,
    scopedMaterial?.load ?? loadRecentMaterial,
    false,
    Boolean(onOpenReport),
    tabAuthority,
    undefined,
    Boolean(scopedMaterial),
    scopedMaterial?.subscribe,
    paintPort(painted.publishMaterial),
  );
  const media = useRecentSavedMaterial(
    readsActive,
    ownership,
    loadRecentSourceMaterial,
    false,
    pagedAudio || pagedDocuments,
    tabAuthority,
    subscribeRecentSourceSaved,
    true,
    undefined,
    paintPort(painted.publishMedia),
  );
  const records = useRecentRecordEntries(props, media.rows, reports.rows);
  const streams = [
    ...(onOpenReport ? [reports] : []),
    ...(pagedAudio || pagedDocuments ? [media] : []),
  ];
  const { refresh, refreshInFlight, refreshing, retryRefresh } =
    useRecordsRecentRefresh(streams, reports.isRouteCurrent, () => {});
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
  const isFresh =
    streams.length > 0 && streams.every(stream => stream.state === 'ready');
  const { holding, snapshot, rebuilt, revision, warm } =
    resolveMountedRecentPaint(
      mounted.retained,
      warmEligible ? painted.warm : undefined,
      ownershipReady && isFresh,
      ownershipReady && loadErrors.length > 0,
      media,
      reports,
      shield?.bound === true ? painted.suspendedPaint : undefined,
    );
  useLayoutEffect(() => {
    if (loadErrors.length && ownershipReady && mounted.retained)
      mounted.clear();
    // Even when the other stream failed, a certified prefix can already be
    // visible. Capture exactly that paint, not raw/unresolved source rows.
    if (
      ownershipReady &&
      !refreshing &&
      (rebuilt || (!snapshot && certified.length > 0))
    )
      mounted.commit({ records: certified, groups }, media, reports);
    if (!warm && painted.warm) painted.rejectWarm();
    if (isFresh && !refreshing && loadErrors.length === 0)
      painted.recordPaint(
        { records: certified, groups },
        true,
        media.rows,
        reports.rows,
      );
  });
  // Painted pixels held under the native cover are not eligible for a new
  // foreground presentation until the original external version is checked.
  const checkingReturn =
    painted.checkingReturn && AppState.currentState === 'active';
  return {
    records: checkingReturn ? [] : (snapshot?.records ?? certified),
    holdingMountedList: holding || checkingReturn,
    retainedReadIsCurrent: mounted.retainedReadIsCurrent,
    shieldRecords: presentationEligible && shield?.available === true,
    presentationRevision:
      !checkingReturn && revision !== undefined
        ? [revision, painted.returnRevision ?? 0].join(':')
        : undefined,
    confirmedReturnGeneration: painted.confirmedReturnGeneration,
    isFresh,
    warmPaint: Boolean(warm),
    warmInteractive: Boolean(warm && painted.reproveWarm),
    groups: checkingReturn ? [] : (snapshot?.groups ?? groups),
    retrySources,
    retryProtectedPaint: () => refresh(),
    openRecord: bindRecentRecordOpen(
      props,
      reports,
      media,
      warm && { records: warm.records, reprove: painted.reproveWarm },
    ),
    isCurrent: reports.isRouteCurrent,
    // An idle cursor has not proved emptiness, even before the route takes focus.
    isLoading: [
      legacyRecordingState,
      legacyDocumentState,
      ...(warm ? [] : streams.map(stream => stream.state)),
    ].some(state => state === 'loading' || state === 'idle'),
    loadErrors,
  };
}
