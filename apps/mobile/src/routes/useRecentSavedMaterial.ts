import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { reopenCertifiedRecentAgentMemory } from '../generatedReports/recentMemoryTap';
import { reportOpenExpired } from '../generatedReports/retainedReportTap';
import { reopenCertifiedRecentSummary } from '../generatedReports/recentSummaryTap';
import { selectedRecentSummary } from '../generatedReports/catalogRowOwner';
import { useGeneratedReportAccess } from '../generatedReports/useGeneratedReportAccess';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import type { RecordsTabAuthority } from './useAppRootTab';
import {
  openRecentSavedRow,
  type RecentRowSelection,
} from './openRecentSavedRow';
import type { RecentPageRefresh } from './recentPageRefresh';
import {
  coverRecentStream,
  type RecentWarmPaintPort,
  useRecentOwnedInvalidation,
  useRecentTabCover,
} from './recentStreamCover';
import {
  requestRecentSavedMaterialPage,
  type LoadRecentPage,
  type RecentPageRow,
  type RecentPageState,
  type RecentPageWitness,
} from './requestRecentSavedMaterialPage';
export function useRecentSavedMaterial<Row extends RecentPageRow>(
  active: boolean,
  ownership: NavigationRouteOwnership | undefined,
  load: LoadRecentPage<Row>,
  keepPages = false,
  enabled = true,
  tabAuthority?: RecordsTabAuthority,
  subscribeChanges = subscribeConversationVisibility,
  _requireBridge = false,
  subscribeOwnedChanges?: (
    current: () => boolean,
    invalidate: () => void,
  ) => () => void,
  warm?: RecentWarmPaintPort,
  metadataOnly = false,
) {
  const route = useRef({ active, ownership });
  route.current = { active, ownership };
  const mounted = useRef(false);
  const visibilityRevision = useRef(0);
  const witnesses = useRef(new Map<Row, RecentPageWitness>());
  const pending = useRef<AbortController | null>(null);
  const forgetWitnesses = useCallback(() => {
    for (const witness of new Set(witnesses.current.values()))
      witness.dispose?.();
    witnesses.current.clear();
  }, []);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      // Root tabs share a stack key; unmount is their independent liveness fence.
      mounted.current = false;
      pending.current?.abort();
      forgetWitnesses();
    };
  }, [forgetWitnesses]);
  const isMountedOwner = useCallback(
    () =>
      mounted.current &&
      route.current.active &&
      (route.current.ownership?.isCurrent() ?? true),
    [],
  );
  const captureCurrent = useCallback(() => {
    const isTabCurrent = tabAuthority?.capture();
    return () => isMountedOwner() && (isTabCurrent?.() ?? true);
  }, [isMountedOwner, tabAuthority]);
  const isRouteCurrent = captureCurrent();
  const [rows, setRows] = useState<readonly Row[]>([]);
  const [state, setState] = useState<RecentPageState>('idle');
  const [more, setMore] = useState(true);
  const [pageEpoch, setPageEpoch] = useState(0);
  const generation = useRef(0);
  const published = useRef<readonly Row[]>([]);
  const abort = useCallback(() => {
    generation.current += 1;
    pending.current?.abort();
    pending.current = null;
    // A rejected pagination read must not replace the retained page on Back.
    setState(previous =>
      previous === 'loading'
        ? published.current.length
          ? 'ready'
          : 'idle'
        : previous,
    );
  }, []);
  const reset = useCallback(() => {
    visibilityRevision.current++;
    abort();
    published.current = [];
    forgetWitnesses();
    setRows([]);
    setMore(true);
    setState('idle');
    setPageEpoch(version => version + 1);
  }, [abort, forgetWitnesses]);
  const warmPublish = warm?.publish;
  const awaitWriterSettlement = warm?.awaitWriterSettlement;
  const settledOwner = warm?.settledOwner;
  const invalidate = useCallback(() => {
    warmPublish?.();
    reset();
  }, [reset, warmPublish]);
  const cover = useCallback(
    () => coverRecentStream(settledOwner, reset, invalidate),
    [invalidate, reset, settledOwner],
  );
  // A real changed or unverifiable source revision offers Retry. No lock
  // notification or app-side protection witness takes part.
  const refuse = useCallback(() => {
    invalidate();
    setState('refused');
  }, [invalidate]);
  const { accessVersion, canAccess } = useGeneratedReportAccess(
    active && enabled,
    ownership,
    invalidate,
    abort,
    keepPages,
    metadataOnly ? abort : warmPublish ? reset : undefined,
    metadataOnly ? abort : settledOwner ? cover : undefined,
  );
  const previousScopedLoader = useRef(subscribeOwnedChanges ? load : undefined);
  useLayoutEffect(() => {
    const next = subscribeOwnedChanges ? load : undefined;
    if (next === previousScopedLoader.current) return;
    previousScopedLoader.current = next;
    cover();
  }, [load, subscribeOwnedChanges, cover]);
  useRecentOwnedInvalidation({
    active: active && enabled,
    captureCurrent,
    canAccess,
    invalidate,
    pageEpoch,
    subscribeOwnedChanges,
    visibilityRevision,
  });
  // Commits can finish after the user changes tabs or before the route focuses again.
  useEffect(
    () => (enabled ? subscribeChanges(invalidate) : undefined),
    [enabled, invalidate, subscribeChanges],
  );
  useRecentTabCover(tabAuthority, metadataOnly ? abort : cover);
  const request = useCallback(
    (before?: Row, epoch?: RecentPageRefresh) =>
      requestRecentSavedMaterialPage(
        {
          captureCurrent,
          canAccess,
          metadataOnly,
          awaitWriterSettlement,
          load,
          refuse,
          forgetWitnesses,
          pending,
          generation,
          witnesses,
          published,
          setRows,
          setMore,
          setState,
        },
        before,
        epoch,
      ),
    [
      canAccess,
      captureCurrent,
      forgetWitnesses,
      load,
      metadataOnly,
      refuse,
      awaitWriterSettlement,
    ],
  );
  useEffect(() => {
    if (active && enabled && !warm?.blocked && state === 'idle') request();
  }, [
    accessVersion,
    active,
    enabled,
    pageEpoch,
    request,
    state,
    warm?.blocked,
  ]);
  async function open(row: Row, select: RecentRowSelection<Row>) {
    const initial = generation.current;
    const current = () =>
      generation.current === initial && isRouteCurrent() && canAccess();
    if (!current() || !published.current.includes(row)) return;
    const memory = reopenCertifiedRecentAgentMemory(row, current, select);
    if (memory) return memory;
    const witness = () => witnesses.current.get(row);
    const certified = reopenCertifiedRecentSummary(row, current, witness);
    if (certified) {
      const selected = await certified;
      const proof = selected && selectedRecentSummary(selected);
      if (selected && proof && current())
        await select(selected, () => proof.verify(current), current);
      else if (current()) reportOpenExpired();
      return;
    }
    return openRecentSavedRow(
      row,
      select,
      current,
      witness,
      metadataOnly ? () => {} : refuse,
    );
  }
  const pageGeneration = generation.current;
  const tail = rows[rows.length - 1];
  return {
    rows,
    pageEpoch,
    state: state === 'idle' && active && enabled ? ('loading' as const) : state,
    more,
    open,
    isRouteCurrent,
    prepareRefresh: (epoch: RecentPageRefresh) => {
      if (epoch.signal.aborted || !isRouteCurrent() || !canAccess())
        return Promise.resolve(false);
      abort();
      setPageEpoch(version => version + 1);
      return request(undefined, epoch);
    },
    loadMore: () =>
      isRouteCurrent() &&
      generation.current === pageGeneration &&
      tail === published.current[published.current.length - 1]
        ? request(tail)
        : Promise.resolve(false),
  };
}
