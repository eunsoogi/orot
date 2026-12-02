import { resumeStatementMemoryAfterRead } from './resumeStatementMemoryAfterRead';
import { reportSavedMemoryRead } from './savedMemoryReadDiagnostics';
import {
  observeSavedMemoryReadOwnership,
  type ReadySavedMemoryRead,
} from './savedMemoryReadOwnership';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { SavedMemoryLoaderContext } from './SavedMemoryLoaderContext';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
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
/** Shared protected read lifecycle for list and detail. Invalidations erase text before cleanup settles. */
export function useSavedMemories(
  suppliedLoad?: () => Promise<SavedMemory[]>,
  enabled = true,
  ownership?: NavigationRouteOwnership,
  target: 'list' | { readonly detailId: string | undefined } = 'list',
) {
  // Distinguish a detail without a selection from the browser in read snapshots.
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
    setRead(null);
    setState('idle');
  }, [clearReadTimer]);

  const canRead = useCallback(
    () => enabled && active.current && (ownership?.isCurrent() ?? true),
    [enabled, ownership],
  );
  const read = useCallback(
    async (resumeMaintenance: boolean) => {
      // Refuse ownership loss even before the retained route's React focus changes.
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
      setRead(null);
      // Bound the UI wait, not the database transaction. Never close a shared connection
      // or treat a timeout as empty storage; discard its late result and offer a fresh read.
      timer.current = setTimeout(() => {
        if (generation.current !== request) return;
        generation.current += 1;
        timer.current = null;
        reportSavedMemoryRead('saved_memory_wait', 'timeout');
        setState('failed');
      }, READ_WAIT_MS);
      try {
        const rows = await load();
        const isLive = () => generation.current === request && active.current;
        const isCurrent = () => isLive() && canRead();
        if (!isCurrent()) return;
        // Historical read-only access is a selected-detail capability, never a list,
        // evidence, export, or injected fixture loader capability.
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
            ? () => isLive() && ownership?.isRouteActive?.() === true
            : () => false;
        canRetainManualDetail.current = isRetained;
        setRead({
          rows: result,
          request,
          load,
          isCurrent,
          canDisplay: () => isCurrent() || isRetained(),
          historicalDetailId,
          // The detail reader can resume only after its current-reference read succeeds.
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
  // A detail pull only reopens the saved record; it must not process queued memory.
  const refreshReadOnly = useCallback(() => read(false), [read]);

  useEffect(() => {
    // Deletion fences invalidate cached text and pending reads, even if later cleanup fails.
    // Deletion notifications do not start reads: cleanup may have failed after invalidation.
    // Clear immediately; allow explicit recovery or the existing foreground/focus reload.
    const invalidate = () => {
      close();
      if (active.current && enabled) setState('invalidated');
    };
    const unsubscribeClear = subscribeLocalDataClear(invalidate);
    const unsubscribeSource = subscribeLocalSourceDeletion(invalidate);
    const unsubscribeOwner = observeSavedMemoryReadOwnership(
      ownership,
      canRetainManualDetail,
      close,
      refresh,
    );
    // A lock can arrive while React Native still reports active and the keyed
    // connection is warm. Revoke rendered or pending local historical text.
    const protection =
      historicalDetailId && load === loadUnifiedLocalMemories
        ? conversationExecutionNative()
        : null;
    const unsubscribeProtection = protection?.bridgeAvailable
      ? protection.subscribe(event => {
          if (event.kind === 'protectedData' && !event.available) invalidate();
        })
      : undefined;
    const subscription = AppState.addEventListener('change', next => {
      active.current = enabled && next === 'active';
      if (!active.current) close();
      else refresh();
    });
    // Wait for confirmed foreground state; an unknown initial state is not permission to expose local text.
    active.current = enabled && AppState.currentState === 'active';
    if (active.current) {
      refresh();
    } else close();
    return () => {
      if (timer.current !== null)
        reportSavedMemoryRead('saved_memory_wait', 'cancelled');
      clearReadTimer();
      generation.current += 1;
      subscription.remove();
      unsubscribeOwner?.();
      unsubscribeProtection?.();
      unsubscribeClear();
      unsubscribeSource();
    };
  }, [
    refresh,
    close,
    clearReadTimer,
    enabled,
    ownership,
    historicalDetailId,
    load,
  ]);

  // The route and loader can change before passive cleanup runs. Never hand
  // their previous snapshot (or its detail capability) to the next render.
  const readyRead =
    enabled &&
    loadedSnapshot?.load === load &&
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
    readyRead,
  };
}
