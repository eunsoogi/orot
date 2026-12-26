import { resumeStatementMemoryAfterRead } from './resumeStatementMemoryAfterRead';
import { reportSavedMemoryRead } from './savedMemoryReadDiagnostics';
import {
  withReviewRequest,
  presentSavedMemoryRead,
  retainsRouteData,
  type SavedMemoryReadIdentity,
  type ReadySavedMemoryRead,
  type SavedMemoryTarget,
} from './savedMemoryReadOwnership';
import { displayReadLocked } from '../storage/unreadDisplay';
import { useSavedMemoryWait } from './useSavedMemoryWait';
import { useUnreadMemoryDetail } from './useUnreadMemoryDetail';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { SavedMemoryLoaderContext } from './SavedMemoryLoaderContext';
import { AppState } from 'react-native';
import { savedMemoryDatabaseOwner } from './savedMemoryReturn';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { useSavedMemoryCommitFollow } from './useSavedMemoryCommitFollow';
import {
  isGeneratedReportMemory,
  loadUnifiedLocalMemories,
  type SavedMemory,
} from './unifiedSavedMemories';
export type { SavedMemory } from './unifiedSavedMemories';
export function useSavedMemories(
  suppliedLoad?: () => Promise<SavedMemory[]>,
  enabled = true,
  ownership?: NavigationRouteOwnership,
  target: SavedMemoryTarget = 'list',
) {
  const historicalDetailId =
    target === 'list' ? undefined : (target.detailId ?? null);
  const unread = useUnreadMemoryDetail(enabled && target !== 'list', (...a) =>
    read(...a),
  );
  const selected = useRef<(() => boolean) | undefined>(undefined);
  selected.current = target === 'list' ? undefined : target.owner;
  const contextLoad = useContext(SavedMemoryLoaderContext);
  const load = suppliedLoad ?? contextLoad;
  const [loadedSnapshot, setRead] = useState<ReadySavedMemoryRead | null>(null);
  const [state, setState] = useState<
    'idle' | 'loading' | 'ready' | 'failed' | 'invalidated'
  >('idle');
  const [readOnlyRequest, setReadOnlyRequest] =
    useState<SavedMemoryReadIdentity | null>(null);
  const generation = useRef(0);
  const enabledNow = useRef(enabled);
  enabledNow.current = enabled;
  const started = useRef(false);
  const quietToken = useRef(0);
  const wait = useSavedMemoryWait();
  const close = useCallback(() => {
    wait.cancel();
    generation.current += 1;
    started.current = false;
    unread.release();
    setRead(null);
    setState('idle');
  }, [wait, unread]);
  const ownsData = useCallback(() => retainsRouteData(ownership), [ownership]);
  const canAct = useCallback(
    () =>
      enabledNow.current &&
      ownership?.isCurrent() !== false &&
      AppState.currentState === 'active',
    [ownership],
  );
  const read = useCallback(
    async (resumeMaintenance: boolean, quiet = false) => {
      if (!enabledNow.current || !ownsData()) return;
      // A selection whose listing database was replaced reads nothing more.
      if (selected.current?.() === false) return setState('invalidated');
      // A committed change re-reads quietly; shown rows stay until replaced.
      const selectedOwner = selected.current;
      const base = generation.current;
      const token = ++quietToken.current;
      let request = base;
      const attempt = unread.begin(resumeMaintenance, quiet);
      const listing = historicalDetailId === undefined;
      if (!quiet) {
        started.current = true;
        unread.release();
        request = ++generation.current;
        setReadOnlyRequest(
          resumeMaintenance ? null : { load, ownership, historicalDetailId },
        );
        setState('loading');
        setRead(null);
        wait.start(() => {
          if (generation.current !== request) return;
          generation.current += 1;
          reportSavedMemoryRead('saved_memory_wait', 'timeout');
          if (!listing && attempt.changed()) return unread.again(attempt);
          setState('failed');
          unread.hold(attempt);
        });
      }
      try {
        const pendingRead = () =>
          ownsData() &&
          selected.current === selectedOwner &&
          selectedOwner?.() !== false &&
          generation.current === request &&
          (!quiet || quietToken.current === token);
        // An opened memory waits for the unlock; the list keeps its own Retry.
        if (!listing && (await displayReadLocked())) {
          if (generation.current !== request) return;
          unread.hold(attempt);
          return wait.cancel();
        }
        const readStored = () => loadUnifiedLocalMemories(pendingRead, listing);
        const rows =
          load === loadUnifiedLocalMemories ? await readStored() : await load();
        const superseded = () =>
          quiet &&
          (generation.current !== base || quietToken.current !== token);
        if (superseded() || !ownsData()) return;
        const database = savedMemoryDatabaseOwner(rows);
        const owner = selected.current;
        const owned = () => database?.() !== false && owner?.() !== false;
        const isLive = () => generation.current === request && ownsData();
        const canDisplay = () => isLive() && owned();
        const isCurrent = () => canDisplay() && canAct();
        const retired = () => {
          if (isLive() && !owned()) setState('invalidated');
          return !canDisplay();
        };
        if (retired()) return;
        const selectedDetail = rows.find(row => row.id === historicalDetailId);
        const missingCurrentSource =
          load === loadUnifiedLocalMemories &&
          selectedDetail &&
          'unavailableReason' in selectedDetail &&
          selectedDetail.unavailableReason;
        const result =
          selectedDetail && missingCurrentSource === 'unverifiable_parent'
            ? await withReviewRequest(
                rows,
                selectedDetail,
                canDisplay,
                await import('../storage/readHistoricalSavedMemory'),
                readStored,
              )
            : rows;
        if (superseded() || retired()) return;
        if (quiet) {
          // Only now: the shown rows belong to the previous request until these
          // replace them. Supersedes an in-flight foreground read and its timer.
          request = ++generation.current;
          wait.clear();
        }
        if (!quiet) reportSavedMemoryRead('saved_memory_wait', 'completed');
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
        unread.release();
        if (
          resume &&
          (historicalDetailId === undefined ||
            (selectedDetail && !missingCurrentSource && !isHealthSummary)) &&
          isCurrent()
        )
          resumeStatementMemoryAfterRead(isCurrent);
      } catch {
        const reason = listing ? 'failed' : await attempt.reason();
        const live = !quiet || quietToken.current === token;
        if (live && generation.current === request && ownsData()) {
          if (reason === 'again') unread.again(attempt);
          else unread.hold(attempt);
          if (reason !== 'failed') return wait.cancel();
          if (!quiet) reportSavedMemoryRead('saved_memory_wait', 'failed');
          setState(selectedOwner?.() === false ? 'invalidated' : 'failed');
        }
      } finally {
        if (generation.current === request) wait.clear();
      }
    },
    [load, wait, unread, canAct, ownsData, historicalDetailId, ownership],
  );
  const refresh = useCallback(() => read(true), [read]);
  const refreshReadOnly = useCallback(() => read(false), [read]);
  const refreshQuietly = useCallback(() => read(false, true), [read]);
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
      wait.cancel();
      generation.current += 1;
      started.current = false;
      unread.release();
      unsubscribeOwner?.();
      unsubscribeClear();
      unsubscribeSource();
    };
  }, [
    refresh,
    refreshQuietly,
    close,
    wait,
    unread,
    ownership,
    ownsData,
    invalidate,
  ]);
  useEffect(() => {
    if (enabled && !started.current && state !== 'invalidated') refresh();
  }, [enabled, refresh, state]);
  useSavedMemoryCommitFollow({ enabled, started, ownsData, refreshQuietly });
  return {
    ...presentSavedMemoryRead({
      loadedSnapshot,
      readOnlyRequest,
      identity: { load, ownership, historicalDetailId },
      state,
      enabled,
      canAct,
    }),
    refresh,
    refreshReadOnly,
  };
}
