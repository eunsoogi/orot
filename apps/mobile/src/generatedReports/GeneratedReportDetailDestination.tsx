import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import { subscribeRecentMaterialChanges } from '../storage/agentMemoryVisibilityEvents';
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
  const { canAccess, ownsData } = useRetainedRouteDataAccess(
    active,
    ownership,
    invalidate,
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
      if (refresh ? !canAccess() : !ownsData()) return;
      const controller = new AbortController();
      refresh?.claim(controller);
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
        if (reader.catalogOwnerCurrent?.() === false) return invalidate();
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
      }
    },
    [abort, canAccess, invalidate, ownsData, row],
  );
  readRef.current = () => {
    read().catch(() => undefined);
  };
  // A displayed report is not rechecked on every database write. Source
  // deletions and data clears reach it through useRetainedRouteDataAccess. A
  // committed saved-material or memory change, which can cascade into this
  // report, rereads it in place: a removed report becomes unavailable, a kept
  // one stays visible, and a genuine read failure still shows as a failure.
  const rereadRef = useRef<() => void>(() => {});
  rereadRef.current = () => {
    if (!started.current) return;
    if (stateRef.current.status !== 'ready') {
      if (request.current) readRef.current();
      return;
    }
    read({
      keepVisible: true,
      verify: async () => true,
      claim: () => {},
    }).catch(() => undefined);
  };
  useEffect(() => {
    // Conversation reports already invalidate on conversation visibility.
    if (row.origin === 'conversation') return;
    return subscribeRecentMaterialChanges(() => rereadRef.current());
  }, [row.origin]);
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
