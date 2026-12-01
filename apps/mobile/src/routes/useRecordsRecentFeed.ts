import { useLayoutEffect, useRef, useState } from 'react';
import { loadRecentMaterial } from '../generatedReports/recentMaterialReader';
import { useNavigationRouteRefresh } from '../navigation/navigationRouteRefresh';
import { subscribeRecentSourceSaved } from '../storage/recentSourceEvents';
import type { RecordsRecentSourcesProps } from './RecordsRecentSources';
import {
  groupRecentRecords,
  recentPageSize,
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
import { useRecentPageDemand } from './useRecentPageDemand';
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
  shield?: Readonly<{ available: boolean; bound: boolean }>,
) {
  const {
    active = true,
    ownership,
    tabAuthority,
    recentMaterialReadyLease,
    retainedPaintOwner,
    showAll = false,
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
  // Read readiness retires on phase changes; the attached UIKit view does not.
  const warmEligible =
    (presentationEligible && !!recentMaterialReadyLease) ||
    (!!retainedPaintOwner && pagedAudio && pagedDocuments && !!onOpenReport);
  const painted = useSettledRecentPaint<RecentPaint>(
    warmEligible,
    ownership,
    tabAuthority,
    retainedPaintOwner,
    recentMaterialReadyLease,
    active,
  );
  const mounted = useMountedRecentRoutePaint<RecentPaint>(
    presentationEligible && shield?.bound === true,
    ownership,
    tabAuthority,
    recentMaterialReadyLease?.database,
  );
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
          awaitWriterSettlement: !showAll,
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
    showAll,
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
    showAll,
    pagedAudio || pagedDocuments,
    tabAuthority,
    subscribeRecentSourceSaved,
    true,
    undefined,
    paintPort(painted.publishMedia),
  );
  const [limit, setLimit] = useState(recentPageSize);
  const requestedDepth = useRef(recentPageSize);
  const reportDemand = useRecentPageDemand(
    reports,
    recentPageSize,
    mounted.retained?.depths.material,
  );
  const mediaDemand = useRecentPageDemand(
    media,
    recentPageSize,
    mounted.retained?.depths.media,
  );
  const records = useRecentRecordEntries(props, media.rows, reports.rows);
  const streams = [
    ...(onOpenReport ? [reports] : []),
    ...(pagedAudio || pagedDocuments ? [media] : []),
  ];
  const { refresh, refreshInFlight, refreshing, retryRefresh } =
    useRecordsRecentRefresh(streams, reports.isRouteCurrent, () => {
      requestedDepth.current = recentPageSize;
      setLimit(recentPageSize);
    });
  useNavigationRouteRefresh(showAll && active && streams.length > 0, refresh);
  const legacyRecordingState = pagedAudio ? 'ready' : recordingState;
  const legacyDocumentState = pagedDocuments ? 'ready' : documentsState;
  const { certified, partial, loadErrors } = describeRecentFeed(records, {
    reports: onOpenReport ? reports : undefined,
    media: pagedAudio || pagedDocuments ? media : undefined,
    legacyRecordingFailed: legacyRecordingState === 'failed',
    legacyDocumentFailed: legacyDocumentState === 'failed',
    documentsError,
  });
  const groups = groupRecentRecords(certified, new Date(), showAll ? limit : 5);
  const hasKnownMore = certified.length > limit;
  const canAdvance =
    !refreshing &&
    !partial &&
    (hasKnownMore ||
      (Boolean(onOpenReport) && reportDemand.canAdvance) ||
      ((pagedAudio || pagedDocuments) && mediaDemand.canAdvance));
  function showMore() {
    if (
      !reports.isRouteCurrent() ||
      refreshInFlight.current ||
      !canAdvance ||
      requestedDepth.current !== limit
    )
      return;
    const nextDepth = limit + recentPageSize;
    requestedDepth.current = nextDepth;
    setLimit(nextDepth);
    if (onOpenReport) reportDemand.requestMore();
    if (pagedAudio || pagedDocuments) mediaDemand.requestMore();
  }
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
        limit === recentPageSize,
        media.rows,
        reports.rows,
      );
  });
  return {
    records: snapshot?.records ?? certified,
    holdingMountedList: holding,
    shieldRecords: presentationEligible && shield?.available === true,
    presentationRevision: revision,
    isFresh,
    warmPaint: Boolean(warm),
    warmInteractive: Boolean(warm && painted.reproveWarm),
    groups: snapshot?.groups ?? groups,
    showMore,
    retrySources,
    retryProtectedPaint: () => refresh(),
    openRecord: bindRecentRecordOpen(
      props,
      reports,
      media,
      warm && { records: warm.records, reprove: painted.reproveWarm },
    ),
    isCurrent: reports.isRouteCurrent,
    more:
      !partial &&
      (hasKnownMore ||
        streams.some(stream => stream.more && stream.rows.length > 0)),
    // An idle cursor has not proved emptiness, even before the route takes focus.
    isLoading: [
      legacyRecordingState,
      legacyDocumentState,
      ...(warm ? [] : streams.map(stream => stream.state)),
    ].some(state => state === 'loading' || state === 'idle'),
    canAdvance,
    loadErrors,
  };
}
