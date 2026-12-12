import { useEffect, useRef, useState } from 'react';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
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
  const [outcome, setOutcome] = useState<
    SettingsHealthSyncResult['status'] | null
  >(null);
  const [attemptedFeatures, setAttemptedFeatures] = useState<
    readonly HealthKitAutoSyncFeature[]
  >([]);
  const [authorizationFailure, setAuthorizationFailure] =
    useState<SettingsHealthSyncResult['authorizationFailure']>();
  const [readbackFailed, setReadbackFailed] = useState(false);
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
      settledRef.current();
    }
    wasActive.current = runActive;
  }, [runActive]);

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
      setOutcome('retryable');
      return;
    }
    setOutcome(result.status);
    setAuthorizationFailure(result.authorizationFailure);
    setAttemptedFeatures(result.attemptedFeatures);
    try {
      const snapshot = await loadStatus();
      if (mounted.current) onSnapshot(snapshot);
    } catch {
      // Keep the returned attempt result authoritative when its checkpoint cannot be reread.
      if (mounted.current) setReadbackFailed(true);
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
    setOutcome(null);
    setAuthorizationFailure(undefined);
    setAttemptedFeatures([]);
    setReadbackFailed(false);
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
    outcome,
    attemptedFeatures,
    authorizationFailure,
    readbackFailed,
    retry,
  };
}
