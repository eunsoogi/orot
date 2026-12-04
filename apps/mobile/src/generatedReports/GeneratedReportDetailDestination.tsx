import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import { useCommittedReportReread } from './useCommittedReportReread';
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
}: GeneratedReportDetailDestinationProps) {
  const request = useRef<AbortController | null>(null);
  const started = useRef(false);
  const dataOwner = useRef<(() => boolean) | undefined>(undefined);
  // The database owner of the first body shown. Every later read of this
  // selection is bound to it; a replaced owner retires the selection.
  const selectedOwner = useRef<(() => boolean) | undefined>(undefined);
  // A data clear, route loss or replaced owner retires the selection for good.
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
        // Leaving or covering the route cancels only a first read that has
        // not produced a body yet; displayed reports stay as they are.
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
  // The route data hook passes a source deletion's (origin, ids) to this
  // callback and calls it with no arguments for a clear or route loss.
  const rereadAfterDeletion = useRef<() => void>(() => {});
  const dataEvent = useCallback(
    (...event: unknown[]) =>
      event.length ? rereadAfterDeletion.current() : invalidate(),
    [invalidate],
  );
  const { canAccess, ownsData } = useRetainedRouteDataAccess(
    active,
    ownership,
    dataEvent,
    abort,
    () => dataOwner.current?.() !== false,
    undefined,
    true,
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
      // Never show another database's report with the same ID.
      const ownerLost = () => selectedOwner.current?.() === false;
      if (ownerLost()) return invalidate();
      const controller = new AbortController();
      refresh?.claim(controller);
      if (refresh?.keepVisible) inFlightReread.current = controller;
      abort();
      dataOwner.current = undefined;
      request.current = controller;
      const current = () =>
        request.current === controller &&
        !controller.signal.aborted &&
        ownsData();
      if (!refresh?.keepVisible) setState({ status: 'loading' });
      const verify = refresh?.verify;
      try {
        const reader = await openGeneratedReportReader();
        if (!current() || (verify && (!(await verify()) || !current()))) return;
        const detail = await reader.read(
          row,
          controller.signal,
          invalidate,
          undefined,
          true,
        );
        if (!current() || (verify && (!(await verify()) || !current()))) return;
        const prior = refresh?.prior;
        const refreshedTarget = detail?.conversationSources?.target;
        if (prior && !isSameRefreshedReport(prior, refreshedTarget)) {
          invalidate();
          return;
        }
        if (reader.catalogOwnerCurrent?.() === false || ownerLost())
          return invalidate();
        selectedOwner.current ??= reader.catalogOwnerCurrent;
        dataOwner.current = reader.catalogOwnerCurrent;
        setState(
          detail
            ? { status: 'ready', detail, generation: ++generation.current }
            : { status: 'unavailable' },
        );
      } catch {
        if (current()) {
          setState({ status: 'failed' });
        }
      } finally {
        if (inFlightReread.current === controller)
          inFlightReread.current = null;
      }
    },
    [abort, canAccess, invalidate, ownsData, row],
  );
  readRef.current = () => {
    read().catch(() => undefined);
  };
  rereadAfterDeletion.current = useCommittedReportReread({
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
  if (!visible && !sourceTrip.current) return null;
  const owner = request.current;
  const isCurrent = () =>
    Boolean(
      owner &&
      !refreshing.current &&
      request.current === owner &&
      !owner.signal.aborted &&
      canAccess() &&
      dataOwner.current?.() !== false,
    );
  return (
    <GeneratedReportDetailPresentation
      row={row}
      state={
        dataOwner.current?.() === false ? { status: 'unavailable' } : state
      }
      visible={visible}
      onRetry={() => {
        if (
          state.status === 'failed' &&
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
            isCurrent,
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
