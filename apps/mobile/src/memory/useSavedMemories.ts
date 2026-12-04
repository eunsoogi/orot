import { resumeStatementMemoryAfterRead } from './resumeStatementMemoryAfterRead';
import { reportSavedMemoryRead } from './savedMemoryReadDiagnostics';
import {
  observeSavedMemoryReadOwnership,
  type ReadySavedMemoryRead,
} from './savedMemoryReadOwnership';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { SavedMemoryLoaderContext } from './SavedMemoryLoaderContext';
import { AppState } from 'react-native';
import {
  savedMemoryDatabaseOwner,
  observeSavedMemoryReturn,
  type SavedMemoryReturnOwner,
} from './savedMemoryReturn';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import {
  isGeneratedReportMemory,
  isHistoryMemory,
  loadUnifiedLocalMemories,
  type SavedMemory,
} from './unifiedSavedMemories';
export type { SavedMemory } from './unifiedSavedMemories';
const READ_WAIT_MS = 10_000;
export function useSavedMemories(
  suppliedLoad?: () => Promise<SavedMemory[]>,
  enabled = true,
  ownership?: NavigationRouteOwnership,
  target: 'list' | { readonly detailId: string | undefined } = 'list',
) {
  const historicalDetailId =
    target === 'list' ? undefined : (target.detailId ?? null);
  const contextLoad = useContext(SavedMemoryLoaderContext);
  const load = suppliedLoad ?? contextLoad;
  const [loadedSnapshot, setRead] = useState<ReadySavedMemoryRead | null>(null);
  const [state, setState] = useState<
    'idle' | 'loading' | 'ready' | 'failed' | 'invalidated'
  >('idle');
  const [readOnlyRequest, setReadOnlyRequest] = useState<{
    readonly load: typeof load;
    readonly ownership: NavigationRouteOwnership | undefined;
    readonly detailId: typeof historicalDetailId;
  } | null>(null);
  const generation = useRef(0);
  const active = useRef(AppState.currentState === 'active');
  const settled = useRef<SavedMemoryReturnOwner | undefined>(undefined);
  const confirmPending = useRef(false);
  const [blocked, setBlocked] = useState(false);
  const canRetainManualDetail = useRef<() => boolean>(() => false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearReadTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const close = useCallback(() => {
    if (timer.current !== null)
      reportSavedMemoryRead('saved_memory_wait', 'cancelled');
    clearReadTimer();
    generation.current += 1;
    settled.current = undefined;
    confirmPending.current = false;
    setBlocked(false);
    setRead(null);
    setState('idle');
  }, [clearReadTimer]);
  const canRead = useCallback(
    () =>
      enabled &&
      active.current &&
      !confirmPending.current &&
      (ownership?.isCurrent() ?? true),
    [enabled, ownership],
  );
  const read = useCallback(
    async (resumeMaintenance: boolean) => {
      if (!canRead()) return;
      if (timer.current !== null)
        reportSavedMemoryRead('saved_memory_wait', 'cancelled');
      clearReadTimer();
      reportSavedMemoryRead('saved_memory_wait', 'started');
      const request = ++generation.current;
      setReadOnlyRequest(
        resumeMaintenance
          ? null
          : { load, ownership, detailId: historicalDetailId },
      );
      setState('loading');
      settled.current = undefined;
      setRead(null);
      timer.current = setTimeout(() => {
        if (generation.current !== request) return;
        generation.current += 1;
        timer.current = null;
        reportSavedMemoryRead('saved_memory_wait', 'timeout');
        setState('failed');
      }, READ_WAIT_MS);
      try {
        const rows = await load();
        const database = savedMemoryDatabaseOwner(rows);
        const isLive = () => generation.current === request && active.current;
        const isCurrent = () => isLive() && canRead() && (database?.() ?? true);
        if (!isCurrent()) {
          if (isLive() && database?.() === false) setState('invalidated');
          return;
        }
        const selectedDetail = rows.find(row => row.id === historicalDetailId);
        const missingCurrentSource =
          load === loadUnifiedLocalMemories &&
          selectedDetail &&
          'unavailableReason' in selectedDetail &&
          selectedDetail.unavailableReason;
        let result = rows;
        if (missingCurrentSource) {
          const { readHistoricalSavedMemory } =
            await import('../storage/readHistoricalSavedMemory');
          if (!isCurrent()) return;
          const snapshot = await readHistoricalSavedMemory(
            selectedDetail.id,
            isCurrent,
          );
          if (snapshot) {
            result = rows.map(row =>
              row === selectedDetail
                ? { ...row, ...snapshot, historicalSnapshot: true as const }
                : row,
            );
          }
        }
        if (!isCurrent()) return;
        reportSavedMemoryRead('saved_memory_wait', 'completed');
        const resume = resumeMaintenance && load === loadUnifiedLocalMemories;
        const isHealthSummary =
          selectedDetail &&
          isGeneratedReportMemory(selectedDetail) &&
          selectedDetail.reportKind === 'health_summary';
        const isRetained =
          selectedDetail && isHistoryMemory(selectedDetail)
            ? () =>
                isLive() &&
                (database?.() ?? true) &&
                ownership?.isRouteActive?.() === true
            : () => false;
        const canDisplay = () =>
          database?.() === true &&
          generation.current === request &&
          (ownership?.isCurrent() !== false ||
            ownership?.isRouteActive?.() === true);
        if (database) settled.current = { canDisplay };
        canRetainManualDetail.current = isRetained;

        setRead({
          rows: result,
          request,
          ownership,
          load,
          isCurrent,
          canDisplay: () =>
            isCurrent() ||
            isRetained() ||
            (confirmPending.current && canDisplay()),
          historicalDetailId,
          resumeCurrentHealthSummary:
            resume && isHealthSummary
              ? resumeStatementMemoryAfterRead
              : undefined,
        });
        setState('ready');
        if (
          resume &&
          (historicalDetailId === undefined ||
            (selectedDetail && !missingCurrentSource && !isHealthSummary))
        )
          resumeStatementMemoryAfterRead(isCurrent);
      } catch {
        if (generation.current === request && canRead()) {
          reportSavedMemoryRead('saved_memory_wait', 'failed');
          setState('failed');
        }
      } finally {
        if (generation.current === request) clearReadTimer();
      }
    },
    [load, clearReadTimer, canRead, historicalDetailId, ownership],
  );
  const refresh = useCallback(() => read(true), [read]);
  const refreshReadOnly = useCallback(() => read(false), [read]);
  const invalidate = useCallback(() => {
    close();
    if (active.current && enabled) setState('invalidated');
  }, [close, enabled]);
  useEffect(() => {
    const unsubscribeClear = subscribeLocalDataClear(invalidate);
    const unsubscribeSource = subscribeLocalSourceDeletion(invalidate);
    const unsubscribeOwner = observeSavedMemoryReadOwnership(
      ownership,
      canRetainManualDetail,
      close,
      refresh,
    );
    const stopReturn = observeSavedMemoryReturn({
      enabled,
      active,
      settled,
      confirmPending,
      setBlocked,
      close,
      invalidate,
      refresh,
    });
    return () => {
      if (timer.current !== null)
        reportSavedMemoryRead('saved_memory_wait', 'cancelled');
      clearReadTimer();
      generation.current += 1;
      settled.current = undefined;
      confirmPending.current = false;
      stopReturn();
      unsubscribeOwner?.();
      unsubscribeClear();
      unsubscribeSource();
    };
  }, [refresh, close, clearReadTimer, enabled, ownership, invalidate]);
  const readyRead =
    enabled &&
    loadedSnapshot?.load === load &&
    loadedSnapshot.ownership === ownership &&
    loadedSnapshot.historicalDetailId === historicalDetailId &&
    loadedSnapshot.canDisplay()
      ? loadedSnapshot
      : null;
  return {
    rows: readyRead?.rows ?? [],
    state: state === 'ready' && !readyRead ? 'idle' : state,
    refresh,
    refreshReadOnly,
    readOnlyRefreshing:
      state === 'loading' &&
      enabled &&
      readOnlyRequest?.load === load &&
      readOnlyRequest.ownership === ownership &&
      readOnlyRequest.detailId === historicalDetailId &&
      canRead(),
    blocked,
    readyRead,
    onProtectionLost: invalidate,
  };
}
