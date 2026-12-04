import { resumeStatementMemoryAfterRead } from './resumeStatementMemoryAfterRead';
import { reportSavedMemoryRead } from './savedMemoryReadDiagnostics';
import type { ReadySavedMemoryRead } from './savedMemoryReadOwnership';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { SavedMemoryLoaderContext } from './SavedMemoryLoaderContext';
import { AppState } from 'react-native';
import { savedMemoryDatabaseOwner } from './savedMemoryReturn';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import {
  isGeneratedReportMemory,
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
  const enabledNow = useRef(enabled);
  enabledNow.current = enabled;
  const started = useRef(false);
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
    started.current = false;
    setRead(null);
    setState('idle');
  }, [clearReadTimer]);
  const ownsData = useCallback(
    () =>
      (ownership?.isRetained?.() ??
        ownership?.isRouteActive?.() ??
        ownership?.isCurrent()) !== false,
    [ownership],
  );
  const canAct = useCallback(
    () =>
      enabledNow.current &&
      ownership?.isCurrent() !== false &&
      AppState.currentState === 'active',
    [ownership],
  );
  const read = useCallback(
    async (resumeMaintenance: boolean) => {
      if (!enabledNow.current || !ownsData()) return;
      started.current = true;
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
        const isLive = () => generation.current === request && ownsData();
        const canDisplay = () => isLive() && database?.() !== false;
        const isCurrent = () => canDisplay() && canAct();
        if (!canDisplay()) {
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
          if (!canDisplay()) return;
          const snapshot = await readHistoricalSavedMemory(
            selectedDetail.id,
            canDisplay,
          );
          if (snapshot) {
            result = rows.map(row =>
              row === selectedDetail
                ? { ...row, ...snapshot, historicalSnapshot: true as const }
                : row,
            );
          }
        }
        if (!canDisplay()) return;
        reportSavedMemoryRead('saved_memory_wait', 'completed');
        const resume = resumeMaintenance && load === loadUnifiedLocalMemories;
        const isHealthSummary =
          selectedDetail &&
          isGeneratedReportMemory(selectedDetail) &&
          selectedDetail.reportKind === 'health_summary';
        setRead({
          rows: result,
          request,
          ownership,
          load,
          isCurrent,
          canDisplay,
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
            (selectedDetail && !missingCurrentSource && !isHealthSummary)) &&
          isCurrent()
        )
          resumeStatementMemoryAfterRead(isCurrent);
      } catch {
        if (generation.current === request && ownsData()) {
          reportSavedMemoryRead('saved_memory_wait', 'failed');
          setState('failed');
        }
      } finally {
        if (generation.current === request) clearReadTimer();
      }
    },
    [load, clearReadTimer, canAct, ownsData, historicalDetailId, ownership],
  );
  const refresh = useCallback(() => read(true), [read]);
  const refreshReadOnly = useCallback(() => read(false), [read]);
  const invalidate = useCallback(() => {
    close();
    setState('invalidated');
  }, [close]);
  useEffect(() => {
    const unsubscribeClear = subscribeLocalDataClear(invalidate);
    const unsubscribeSource = subscribeLocalSourceDeletion(invalidate);
    const unsubscribeOwner = ownership?.subscribe(() => {
      if (!ownsData()) close();
    });
    return () => {
      if (timer.current !== null)
        reportSavedMemoryRead('saved_memory_wait', 'cancelled');
      clearReadTimer();
      generation.current += 1;
      started.current = false;
      unsubscribeOwner?.();
      unsubscribeClear();
      unsubscribeSource();
    };
  }, [refresh, close, clearReadTimer, ownership, ownsData, invalidate]);
  useEffect(() => {
    if (enabled && !started.current && state !== 'invalidated') refresh();
  }, [enabled, refresh, state]);
  const readyRead =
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
      canAct(),
    blocked: !enabled,
    readyRead,
  };
}
