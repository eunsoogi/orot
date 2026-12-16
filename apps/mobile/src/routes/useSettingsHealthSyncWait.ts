import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import {
  currentHealthKitSyncResultProgress,
  type HealthKitSyncProgress,
} from '../healthkit/syncProgress';
import type { SettingsHealthSyncResult } from '../healthkit/autoSyncLocal';
import { useHealthKitSyncProgress } from '../healthkit/useHealthKitSyncProgress';

type Settled = { readonly result: SettingsHealthSyncResult | null };

/** Waits for a manual HealthKit sync for at most `waitBoundMs`. Past the bound
 * the button is usable again and the copy says the run continues in the
 * background; the run is never cancelled and its later result still shows. */
export function useSettingsHealthSyncWait<Snapshot>({
  retrySync,
  loadStatus,
  waitBoundMs,
  onSnapshot,
  onRunSettled,
}: {
  readonly retrySync: (
    onPromptSettled?: () => void,
    canStart?: () => boolean,
    awaitPermissionDismissal?: () => Promise<boolean>,
  ) => Promise<SettingsHealthSyncResult>;
  readonly loadStatus: () => Promise<Snapshot>;
  readonly waitBoundMs: number;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  /** Re-reads saved state after a run this screen only observed. */
  readonly onRunSettled: () => void;
}) {
  const progress = useHealthKitSyncProgress();
  const runActive = progress.phase !== 'idle';
  const [retrying, setRetrying] = useState(false);
  // Entering while a run is active shows it in progress, under the same bound.
  const [observing, setObserving] = useState(runActive);
  const [continuing, setContinuing] = useState(false);
  const [returned, setReturned] = useState<SettingsHealthSyncResult | null>(
    null,
  );
  const [readbackFailure, setReadbackFailure] =
    useState<SettingsHealthSyncResult | null>(null);
  const outcome =
    returned && currentHealthKitSyncResultProgress(returned) ? returned : null;
  const mounted = useRef(true);
  const wasActive = useRef(runActive);
  const settledRef = useRef(onRunSettled);
  settledRef.current = onRunSettled;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (wasActive.current && !runActive) {
      setObserving(false);
      setContinuing(false);
      // Owner retirement may also return to idle; only a real run rereads saved status.
      if (progress.runSettlement) settledRef.current();
    }
    wasActive.current = runActive;
  }, [runActive, progress.runSettlement]);

  useEffect(() => {
    if (!observing || !runActive) return;
    const timer = setTimeout(() => {
      setObserving(false);
      setContinuing(true);
    }, waitBoundMs);
    return () => clearTimeout(timer);
  }, [observing, runActive, waitBoundMs]);

  async function apply({ result }: Settled) {
    if (!mounted.current) return;
    setContinuing(false);
    if (!result) {
      setReturned({ status: 'retryable', attemptedFeatures: [] });
      return;
    }
    if (!currentHealthKitSyncResultProgress(result)) return;
    const current = () =>
      mounted.current && currentHealthKitSyncResultProgress(result);
    setReturned(result);
    try {
      const snapshot = await loadStatus();
      if (current()) onSnapshot(snapshot);
    } catch {
      // Keep the returned attempt result authoritative when its checkpoint cannot be reread.
      if (current()) setReadbackFailure(result);
    }
  }

  const busy = retrying || (observing && runActive);

  async function retry(
    onPromptSettled?: () => void,
    canStart?: () => boolean,
    awaitPermissionDismissal?: () => Promise<boolean>,
  ) {
    if (busy) {
      onPromptSettled?.();
      return;
    }
    setRetrying(true);
    setContinuing(false);
    setReturned(null);
    setReadbackFailure(null);
    const settled: Promise<Settled> = Promise.resolve()
      .then(() =>
        retrySync(onPromptSettled, canStart, awaitPermissionDismissal),
      )
      .then(
        result => {
          onPromptSettled?.();
          return { result };
        },
        () => {
          onPromptSettled?.();
          return { result: null };
        },
      );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bound = new Promise<'bound'>(resolve => {
      timer = setTimeout(() => resolve('bound'), waitBoundMs);
    });
    const first = await Promise.race([settled, bound]);
    clearTimeout(timer);
    if (first === 'bound') {
      if (mounted.current) {
        setRetrying(false);
        setContinuing(true);
      }
      await apply(await settled);
      return;
    }
    await apply(first);
    if (mounted.current) setRetrying(false);
  }

  return {
    progress,
    busy,
    retrying,
    continuing,
    outcome: outcome?.status ?? null,
    attemptedFeatures: outcome?.attemptedFeatures ?? [],
    authorizationFailure: outcome?.authorizationFailure,
    readbackFailed: outcome !== null && readbackFailure === outcome,
    retry,
  };
}

/** The durable aggregate can predate the already settled shared attempt. */
export function resolveSettingsHealthSyncStatus(
  manual: SettingsHealthSyncResult['status'] | null,
  stored: 'complete' | 'retryable' | undefined,
  live: HealthKitSyncProgress,
  selected: readonly HealthKitAutoSyncFeature[],
) {
  const observedStatus = live.settledStatus;
  const aggregate =
    manual ??
    (observedStatus !== 'skipped' ? observedStatus : undefined) ??
    stored;
  return aggregate === 'complete' &&
    live.phase === 'idle' &&
    live.features.some(
      item => item.state === 'retryable' && selected.includes(item.feature),
    )
    ? 'retryable'
    : aggregate;
}

/** Derive the visible and announced status from the same retained snapshot. */
export function settingsHealthSyncMessage({
  sync,
  stored,
  embedded,
  selected,
  loaded,
  loadFailed,
}: {
  sync: ReturnType<typeof useSettingsHealthSyncWait>;
  stored: 'complete' | 'retryable' | undefined;
  embedded: boolean;
  selected: readonly HealthKitAutoSyncFeature[];
  loaded: boolean;
  loadFailed: boolean;
}) {
  const resultStatus = resolveSettingsHealthSyncStatus(
    sync.outcome,
    stored,
    sync.progress,
    embedded ? selected : [],
  );
  const resultMessage = resultStatus
    ? t(
        embedded && resultStatus === 'complete'
          ? 'settings.syncStatus.healthFooterComplete'
          : `settings.syncStatus.${resultStatus}`,
      )
    : null;
  const running = sync.busy || (embedded && sync.progress.phase !== 'idle');
  const message = !loaded
    ? t(
        loadFailed
          ? 'settings.syncStatus.loadError'
          : 'settings.healthData.loading',
      )
    : selected.length === 0
      ? t('settings.syncStatus.noSelection')
      : sync.continuing
        ? t('settings.syncStatus.continuing')
        : running
          ? t(
              sync.progress.phase === 'preparing'
                ? 'settings.syncStatus.preparing'
                : 'settings.syncStatus.inProgress',
            )
          : (resultMessage ?? t('settings.syncStatus.noResult'));

  const announcement = sync.continuing
    ? message
    : sync.outcome && !running
      ? resultMessage
      : null;
  return { message, announcement };
}
