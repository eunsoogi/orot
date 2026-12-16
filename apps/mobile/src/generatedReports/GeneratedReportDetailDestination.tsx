import {
  loadReportPresentation,
  readRetainedBody,
} from './loadReportPresentation';
import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import { useCommittedReportReread } from './useCommittedReportReread';
import { catalogRowOwner } from './catalogRowOwner';
import { useGeneratedReportDetailRemoval } from './GeneratedReportDetailRemoval';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useNavigationRouteScrollPosition } from '../navigation/NavigationRouteScrollView';
import {
  GeneratedReportDetailPresentation,
  type GeneratedReportDetailPresentationState,
} from './GeneratedReportDetailPresentation';
import { openGeneratedReportReader } from './readers';
import type { GeneratedReportDetailDestinationProps } from './types';
import { useRetainedRouteDataAccess } from '../navigation/useRetainedRouteDataAccess';
import {
  isSameRefreshedReport,
  useGeneratedReportPull,
  type RefreshSelection,
} from './refreshOwnedGeneratedReport';
import {
  openSavedReportCitation,
  useSavedReportPublicCitation,
  type SavedReportSourceTrip,
} from './useSavedReportPublicCitation';
export function GeneratedReportDetailDestination({
  row,
  active,
  ownership,
  openReportSource,
  onDeleted,
}: GeneratedReportDetailDestinationProps) {
  const request = useRef<AbortController | null>(null);
  const started = useRef(false);
  const dataOwner = useRef<(() => boolean) | undefined>(undefined);
  const selectedOwner = useRef(catalogRowOwner(row));
  const retired = useRef(false);
  const inFlightReread = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const sourceTrip = useRef<SavedReportSourceTrip | undefined>(undefined);
  const scroll = useNavigationRouteScrollPosition();
  const externalCitation = useSavedReportPublicCitation();
  const [state, setState] = useState<GeneratedReportDetailPresentationState>({
    status: 'loading',
  });
  const stateRef = useRef(state);
  stateRef.current = state;
  const activeRef = useRef(active);
  activeRef.current = active;
  const readRef = useRef<() => void>(() => {});
  const abort = useCallback(() => {
    request.current?.abort();
    request.current = null;
  }, []);
  const invalidate = useCallback(() => {
    retired.current = true;
    sourceTrip.current = undefined;
    dataOwner.current = undefined;
    abort();
    setState({ status: 'unavailable' });
  }, [abort]);
  useLayoutEffect(
    () =>
      ownership?.subscribe(() => {
        if (ownership.isCurrent() !== false) {
          if (started.current || !activeRef.current) return;
          started.current = true;
          readRef.current();
          return;
        }
        if (!request.current || dataOwner.current) return;
        if (stateRef.current.status === 'ready') return;
        abort();
        started.current = false;
      }),
    [abort, ownership],
  );
  const onDelete = useRef<(retire: () => void) => void>(() => {});
  const { canAccess, ownsData, canActForCurrentRender } =
    useRetainedRouteDataAccess(
      active,
      ownership,
      invalidate,
      abort,
      () => selectedOwner.current?.() !== false,
      undefined,
      true,
      () => onDelete.current(invalidate),
    );
  useLayoutEffect(() => {
    const trip = sourceTrip.current;
    if (!trip) return;
    if (!active) trip.phase = 'covered';
    else if (trip.phase === 'covered') {
      sourceTrip.current = undefined;
      scroll?.restore();
    }
  }, [active, scroll]);
  useEffect(() => {
    if (row.origin === 'conversation')
      return subscribeConversationVisibility(invalidate);
  }, [invalidate, row.origin]);
  const read = useCallback(
    async (refresh?: RefreshSelection) => {
      if (retired.current || (refresh ? !canAccess() : !ownsData())) return;
      const ownerLost = () => selectedOwner.current?.() === false;
      if (ownerLost()) return invalidate();
      const controller = new AbortController();
      refresh?.claim(controller);
      if (refresh?.keepVisible) inFlightReread.current = controller;
      abort();
      dataOwner.current = undefined;
      request.current = controller;
      const owns = () => request.current === controller && ownsData();
      if (!refresh?.keepVisible) setState({ status: 'loading' });
      await loadReportPresentation(
        controller.signal,
        owns,
        async current => {
          const reader = await openGeneratedReportReader(current);
          if (!current()) return;
          selectedOwner.current ??= reader.catalogOwnerCurrent;
          if (ownerLost()) return invalidate();
          const detail = await readRetainedBody(
            reader,
            row,
            controller.signal,
            current,
            invalidate,
            refresh?.verify,
          );
          if (detail === undefined || !current()) return;
          const prior = refresh?.prior;
          const refreshedTarget = detail?.conversationSources?.target;
          if (prior && !isSameRefreshedReport(prior, refreshedTarget))
            return invalidate();
          if (reader.catalogOwnerCurrent?.() === false || ownerLost())
            return invalidate();
          dataOwner.current = reader.catalogOwnerCurrent;
          setState(
            detail
              ? { status: 'ready', detail, generation: ++generation.current }
              : { status: 'unavailable' },
          );
        },
        () => setState({ status: 'failed' }),
      );
      if (inFlightReread.current === controller) inFlightReread.current = null;
    },
    [abort, canAccess, invalidate, ownsData, row],
  );
  readRef.current = () => read().catch(() => undefined);
  onDelete.current = useCommittedReportReread({
    row,
    active,
    activeRef,
    started,
    stateRef,
    request,
    canAccess,
    read,
    readRef,
    abort,
    inFlightReread,
  });
  useEffect(() => {
    if (started.current || !active || !ownsData()) return;
    started.current = true;
    read();
  }, [active, ownsData, read]);
  const refreshing = useGeneratedReportPull({
    active,
    state,
    request,
    canAccess,
    invalidate,
    read,
    hasSourceTrip: () => Boolean(sourceTrip.current),
  });
  const visible = active && ownership?.isCurrent() !== false;
  const owner = request.current;
  const isCurrent = () =>
    owner !== null &&
    !refreshing.current &&
    request.current === owner &&
    !owner.signal.aborted &&
    canAccess() &&
    selectedOwner.current?.() !== false;
  useGeneratedReportDetailRemoval({
    row,
    ownership,
    revision: state.status === 'ready' ? state.generation : undefined,
    visible,
    current: isCurrent,
    presented: isCurrent,
    routeCurrent: () =>
      canActForCurrentRender() && selectedOwner.current?.() !== false,
    onDeleted,
  });
  if (!visible && !sourceTrip.current) return null;
  return (
    <GeneratedReportDetailPresentation
      row={row}
      state={
        selectedOwner.current?.() === false ? { status: 'unavailable' } : state
      }
      visible={visible}
      onRetry={() => {
        if (
          state.status === 'failed' &&
          canActForCurrentRender() &&
          request.current === owner &&
          !refreshing.current
        )
          read();
      }}
      isCurrent={isCurrent}
      sourceOpenFailed={Boolean(
        owner && externalCitation.failedOwner === owner.signal,
      )}
      onOpenCitation={
        openReportSource &&
        ((selection, citation) => {
          if (!owner || state.status !== 'ready') return;
          openSavedReportCitation({
            row,
            detail: state.detail,
            selection,
            citation,
            owner,
            reportOwner: selectedOwner.current,
            isCurrent: () => isCurrent() && canActForCurrentRender(),
            sourceTrip,
            scroll,
            openReportSource,
            externalCitation,
          });
        })
      }
    />
  );
}
