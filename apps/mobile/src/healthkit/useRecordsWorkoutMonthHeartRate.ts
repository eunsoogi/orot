import type { HealthObservationMonthWindow } from '@orot/storage';
import { createRecordRepository } from '@orot/storage';
import { NavigationContext } from '@react-navigation/native';
import { useContext, useLayoutEffect, useState } from 'react';
import { AppState } from 'react-native';
import {
  bindRecordsWorkoutMonthVisibility,
  createRecordsWorkoutMonthProof,
  recordsWorkoutDataVersion,
  type RecordsWorkoutMonthReceipt,
} from './recordsWorkoutMonthReturn';
import { watchSavedReportNativeProtection } from '../generatedReports/savedReportNativeProtection';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import {
  acquireWorkoutReadEpoch,
  awaitIndependentReadSettlement,
  hasPendingWorkoutMetadata,
} from '../storage/protectedReadEpoch';
import {
  subscribeOverviewHeartRateImportCommitted,
  subscribeWorkoutImportCommitted,
} from './workoutImportEvents';
import * as workoutTrace from './workoutReadDiagnostics';
import { createWorkoutProtectionProbe } from './workoutProtectionProbe';
import { loadWorkoutPeriodCohort } from './workoutPeriodCohort';
import {
  readWorkoutPeriodHeartRate,
  type WorkoutPeriodResult,
} from './workoutPeriodNativeRead';
type State = WorkoutPeriodResult | { status: 'idle' | 'reading' };
const startupWriterBudgetMs = 2_500;
const trace = workoutTrace.workoutReadDiagnostics('records');
declare const require: (
  path: '../storage/secureDatabase',
) => typeof import('../storage/secureDatabase');
/** Workout-category selection alone owns this protected, query-only scope. */
export function useRecordsWorkoutMonthHeartRate({
  fromInclusive,
  toInclusive,
}: HealthObservationMonthWindow): State {
  const navigation = useContext(NavigationContext);
  const [state, setState] = useState<State>({ status: 'idle' });
  useLayoutEffect(() => {
    let mounted = true;
    let active: AbortController | undefined;
    let epoch: ReturnType<typeof acquireWorkoutReadEpoch>;
    let accepted: RecordsWorkoutMonthReceipt | undefined;
    const visible = () =>
      AppState.currentState === 'active' && navigation?.isFocused() !== false;
    function retire() {
      active?.abort();
      active = undefined;
      accepted = undefined;
      epoch?.dispose();
      epoch = undefined;
      if (mounted) setState({ status: 'idle' });
    }
    async function read(cause: workoutTrace.WorkoutReadCause) {
      if (!mounted || active || !visible()) return;
      trace.report('route', 'started');
      const end = Date.parse(toInclusive);
      const from = Date.parse(fromInclusive);
      if (!Number.isFinite(end) || !Number.isFinite(from) || !(from < end))
        return;
      const period = {
        fromInclusive,
        toExclusive: new Date(end + 1).toISOString(),
      };
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (!timeZone) return trace.report('route', 'failed');
      const abort = new AbortController();
      active = abort;
      trace.started(cause);
      const owns = () => mounted && active === abort;
      const current = () =>
        owns() &&
        !abort.signal.aborted &&
        visible() &&
        Intl.DateTimeFormat().resolvedOptions().timeZone === timeZone;
      const protection = watchSavedReportNativeProtection(
        abort.signal,
        () => owns() && retire(),
        createWorkoutProtectionProbe(),
        () => accepted !== undefined,
      );
      if (!protection) {
        trace.report('protection', 'missing');
        if (owns()) retire();
        if (mounted && visible()) setState({ status: 'unavailable' });
        return;
      }
      if (!current()) return;
      setState({ status: 'reading' });
      let next: State = { status: 'unavailable' };
      try {
        if (
          !(await trace.observe('protection', protection.confirm)) ||
          !current()
        )
          return;
        const storage = require('../storage/secureDatabase');
        const database = await trace.observe(
          'database',
          storage.openLocalAgentMemoryDatabase,
        );
        if (!current()) return;
        const awaitWriter = () =>
          awaitIndependentReadSettlement(
            database,
            startupWriterBudgetMs,
            abort.signal,
          );
        epoch = acquireWorkoutReadEpoch(database);
        if (!epoch) {
          trace.report('epoch', 'started');
          if (
            !(await awaitWriter()) ||
            !current() ||
            !(await protection.confirm()) ||
            !current() ||
            !storage.isCurrentLocalAgentMemoryDatabase(database)
          )
            return trace.report('epoch', 'failed');
          epoch = acquireWorkoutReadEpoch(database);
        }
        const ownerCurrent = () =>
          current() && storage.isCurrentLocalAgentMemoryDatabase(database);
        const admitted = () => ownerCurrent() && epoch?.current() === true;
        if (!admitted()) return trace.report('epoch', 'cancelled');
        const version = await recordsWorkoutDataVersion(database);
        if (version === undefined || !admitted()) return;
        const cohort = await trace.observe(
          'cohort',
          () =>
            loadWorkoutPeriodCohort(
              createRecordRepository(database),
              period,
              admitted,
            ),
          admitted,
        );
        if (cohort?.length === 0) trace.report('cohort', 'empty');
        if (
          !cohort ||
          !admitted() ||
          !(await trace.observe('reproof', protection.confirm, admitted)) ||
          !admitted()
        )
          return;
        const value = await readWorkoutPeriodHeartRate(
          period,
          cohort,
          abort.signal,
          { timeZone },
        );
        while (admitted() && hasPendingWorkoutMetadata(database)) {
          if (!(await awaitWriter())) return;
        }
        if (
          admitted() &&
          (await protection.confirm()) &&
          admitted() &&
          (await recordsWorkoutDataVersion(database)) === version &&
          admitted()
        ) {
          next = value;
          if (value.status === 'available' || value.status === 'emptyVisible')
            accepted = {
              state: value,
              confirm: protection.confirm,
              revalidate: createRecordsWorkoutMonthProof({
                database,
                period,
                cohort,
                version,
                current: ownerCurrent,
                epochCurrent: () => epoch?.current() === true,
                awaitWriter,
                confirm: protection.confirm,
                adopt(freshEpoch) {
                  epoch?.dispose();
                  epoch = freshEpoch;
                },
              }),
            };
        }
      } catch {
        // An unreadable sample set is unavailable, not zero.
      } finally {
        if (!current()) {
          if (owns()) retire();
        } else {
          setState(next);
          if (!accepted) {
            active = undefined;
            abort.abort();
            epoch?.dispose();
            epoch = undefined;
          }
        }
      }
    }
    const stopVisibility = bindRecordsWorkoutMonthVisibility({
      navigation,
      snapshot: () => accepted,
      visible,
      retire,
      hide: () => setState({ status: 'idle' }),
      publish: setState,
      read,
    });
    const clear = subscribeLocalDataClear(retire);
    const remove = subscribeLocalSourceDeletion(retire);
    const sourceCommitted = () => {
      retire();
      read('sourceCommit');
    };
    const importCommitted = subscribeWorkoutImportCommitted(sourceCommitted);
    const heartCommitted =
      subscribeOverviewHeartRateImportCommitted(sourceCommitted);
    trace.report('route', 'completed');
    read('initial');
    return () => {
      mounted = false;
      retire();
      stopVisibility();
      clear();
      remove();
      importCommitted();
      heartCommitted();
    };
  }, [fromInclusive, toInclusive, navigation]);
  return state;
}
