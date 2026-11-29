import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import {
  createOverviewWorkoutForeground,
  confirmProtection,
  createOverviewWorkoutTaskSlot,
  type OverviewWorkoutReadOwner,
} from './overviewWorkoutForeground';
import { useLayoutEffect, useState } from 'react';
import {
  useOverviewWorkoutSelectionAdmission,
  syncWorkoutChoiceAdoption,
} from './overviewWorkoutSelectionAdmission';
import { createRecordRepository } from '@orot/storage';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  subscribeOverviewWorkoutSources,
  type OverviewHeartSourceLifecycle,
} from './overviewHeartSourceLifecycle';
import { bindAcceptedOverviewWorkoutDisplay } from './acceptedOverviewWorkoutDisplay';
import * as workoutTrace from '../../healthkit/workoutReadDiagnostics';
import { createWorkoutProtectionProbe } from '../../healthkit/workoutProtectionProbe';
import {
  readOverviewWorkoutChoicePeriod,
  overviewWorkoutStorage,
} from './readOverviewWorkoutChoicePeriod';
import type { WorkoutChoiceReceipt } from './earlyWorkoutChoice';
import {
  bindOverviewWorkoutReadScope,
  recoverOverviewWorkoutSnapshot,
  overviewWorkoutReadWindow,
  overviewWorkoutCohortFence,
  type OverviewWorkoutRecovery,
} from './overviewWorkoutSnapshotRecovery';
import {
  acquireWorkoutReadEpoch,
  hasPendingWorkoutMetadata,
  awaitIndependentReadSettlement,
} from '../../storage/protectedReadEpoch';
const unavailable = { status: 'unavailable' } as const;
const loading = { status: 'loading' } as const;
type State = WorkoutPeriodResult | typeof loading;
const trace = workoutTrace.workoutReadDiagnostics('overview');
export function useOverviewWorkoutPeriodHeartRate(
  active: boolean,
  selectionEpoch?: number | null,
  startupWorkoutChoice?: WorkoutChoiceReceipt,
  selectionWitness?: string | null,
  readSavedSelection = false,
  heartSources?: OverviewHeartSourceLifecycle,
) {
  const admission = useOverviewWorkoutSelectionAdmission(
    selectionEpoch,
    startupWorkoutChoice,
    selectionWitness,
  );
  const [state, setState] = useState<State>(unavailable);
  useLayoutEffect(() => {
    const native = active ? conversationExecutionNative() : null;
    if (!native?.bridgeAvailable) {
      if (active) trace.report('protection', 'missing');
      setState(unavailable);
      return;
    }
    const phase = () => native.currentPhase?.() ?? 'unknown';
    const slot = createOverviewWorkoutTaskSlot((retired, showUnavailable) => {
      if (showUnavailable) setState(trace.settlement(unavailable, retired));
      else if (retired) trace.report('settlement', 'cancelled');
    });
    const { current, retire, dropTask } = slot;
    const probe = createWorkoutProtectionProbe();
    const confirm = confirmProtection(current, phase, probe, native);
    async function start(
      cause: workoutTrace.WorkoutReadCause,
      retryInterrupted = true,
      previous?: OverviewWorkoutRecovery,
    ) {
      if (
        !slot.mounted ||
        slot.owner ||
        phase() !== 'active' ||
        !admission.mayStart()
      )
        return;
      trace.started(cause);
      const startup = admission.startup();
      const { period, currentWindow, delay } = overviewWorkoutReadWindow(
        previous?.period,
      );
      const cohortFence = overviewWorkoutCohortFence(previous?.cohort);
      const abort = new AbortController();
      const target: OverviewWorkoutReadOwner = { abort, receipt: startup };
      slot.owner = target;
      target.stopExpiry = admission.expireProvisional(
        startup,
        () => current(target),
        retirePending,
      );
      slot.scheduleBoundary(delay, () => {
        retire();
        start('periodBoundary');
      });
      setState(loading);
      try {
        if (!(await trace.observe('protection', () => confirm(target)))) return;
        const storage = overviewWorkoutStorage();
        const database = await trace.observe(
          'database',
          storage.openLocalAgentMemoryDatabase,
        );
        if (!current(target) || (previous && database !== previous.database))
          return;
        const { signal } = target.abort;
        const awaitWriter = () =>
          awaitIndependentReadSettlement(database, undefined, signal);
        const ownsScope = () =>
          current(target) &&
          currentWindow() &&
          storage.isCurrentLocalAgentMemoryDatabase(database);
        while (ownsScope()) {
          target.epoch = acquireWorkoutReadEpoch(database);
          if (target.epoch) break;
          if (!(await awaitWriter()) || !(await confirm(target)))
            return trace.report('epoch', 'failed');
        }
        const admitted = bindOverviewWorkoutReadScope(
          target,
          ownsScope,
          awaitWriter,
        );
        const repository = createRecordRepository(database);
        const accepted =
          heartSources &&
          bindAcceptedOverviewWorkoutDisplay({
            target,
            database,
            repository,
            period,
            ownsScope,
            awaitWriter,
            confirm: () => confirm(target),
            admitted,
            cohort: cohortFence.dispatched,
          });
        let observedCohort: Parameters<typeof cohortFence.admit>[0] | undefined;
        target.recover = () =>
          recoverOverviewWorkoutSnapshot(target, {
            scope: () => ownsScope() && /^(active|inactive)$/.test(phase()),
            awaitWriter,
            confirm: () => confirm(target),
            pending: () => setState(loading),
            replace: () => {
              const cohort =
                cohortFence.dispatched() ?? observedCohort ?? previous?.cohort;
              dropTask(false);
              start('ownerRecheck', false, { database, period, cohort });
            },
          });
        if (!admitted()) {
          trace.report('epoch', 'cancelled');
          return await target.recover();
        }
        const { result, stale, nativeUnavailable } =
          await readOverviewWorkoutChoicePeriod(startup, period, {
            repository,
            observeSelection: accepted?.observeSelection,
            signal,
            current: admitted,
            confirm: () => confirm(target),
            readSavedSelection,
            waitForOwner: target.waitForOwner,
            observeReadCohort: cohort => (observedCohort = cohort),
            admitNativeCohort: cohortFence.admit,
          });
        target.staleStartup = stale || (!!startup && !admitted());
        const usableResult = !!result && result.status !== 'unavailable';
        while (usableResult && phase() === 'inactive')
          if (!(await confirm(target))) return;
        while (admitted() && hasPendingWorkoutMetadata(database))
          if (!(await awaitWriter()) || !(await confirm(target))) return;
        if (!admitted()) {
          if (!nativeUnavailable) await target.recover();
          return;
        }
        if (startup && !admission.holds(startup)) {
          target.staleStartup = true;
          return;
        }
        if (!result || phase() !== 'active') return;
        target.settled = usableResult;
        if (target.settled) {
          setState(trace.settlement(result));
        } else if (retryInterrupted && target.interrupted) {
          dropTask(false);
          start('interruptedRetry', false);
        }
      } catch {
      } finally {
        if (current(target) && !target.settled) {
          dropTask(!target.staleStartup);
          if (startup && admission.startup() !== startup)
            start('selectionChanged', false);
        }
      }
    }
    const unsubscribeProtection = native.subscribe(
      createOverviewWorkoutForeground({
        phase,
        owner: () => slot.owner,
        confirm,
        current,
        retire,
        start,
        pause: admission.pause,
        restored: probe.restored,
        pending: () => setState(loading),
      }),
    );
    function onSourceChange() {
      const replacing = !!slot.owner && /^(active|inactive)$/.test(phase());
      retire(!replacing && !!slot.owner);
      if (replacing) setState(loading);
      start('sourceCommit');
    }
    const unsubscribeSources = subscribeOverviewWorkoutSources(
      heartSources,
      readSavedSelection,
      onSourceChange,
      retire,
    );
    function retirePending() {
      retire(false);
      setState(loading);
    }
    const stopAdmission = admission.connect(() => {
      if (!syncWorkoutChoiceAdoption(slot.owner, phase, admission))
        retirePending();
      start('selectionChanged');
    });
    if (phase() !== 'active') admission.pause();
    if (phase() === 'inactive' || phase() === 'background') setState(loading);
    start('initial');
    return () => {
      stopAdmission();
      slot.close();
      unsubscribeProtection();
      unsubscribeSources();
    };
  }, [active, admission, heartSources, readSavedSelection]);
  return active ? state : unavailable;
}
