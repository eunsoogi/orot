import {
  executeHealthMetricRead,
  externalHealthMetricReadBudget,
} from './executeHealthMetricRead';
import {
  createHealthMetricReadOwner,
  singleHealthMetricRetry,
  isRetryableHealthMetricRead,
  retireHealthMetricRetry,
  retireHealthMetricRead,
  settleHealthMetricRefresh,
  refreshHealthMetricRead,
} from './healthMetricReadOwner';
import type { HealthObservationMonthWindow } from '@orot/storage';
import { AppState } from 'react-native';
import { useLayoutEffect, useState } from 'react';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { recordsWorkoutImports } from './observeRecordsWorkoutSources';
import { acquireWorkoutReadEpoch } from '../storage/protectedReadEpoch';
import * as workoutTrace from './workoutReadDiagnostics';
import {
  bindRecordsWorkoutMonthCohort,
  settleRecordsMetricWriter,
  confirmRecordsWorkoutRetryCohort,
  createRecordsWorkoutRetryOwner,
  type RecordsWorkoutRetryOwner,
  type RecordsWorkoutMonthState as State,
  recordsWorkoutPeriodForWindow,
  openRecordsWorkoutDatabase,
  recordsWorkoutDatabaseOwner,
} from './recordsWorkoutMonthScope';
import { readWorkoutPeriodHeartRate } from './workoutPeriodNativeRead';
const trace = workoutTrace.workoutReadDiagnostics('records');
export function useRecordsWorkoutMonthHeartRate(
  { fromInclusive, toInclusive }: HealthObservationMonthWindow,
  refreshRevision = 0,
): State {
  const [state, setState] = useState<State>({ status: 'unavailable' });
  useLayoutEffect(() => {
    const protection = conversationExecutionNative();
    const commits = recordsWorkoutImports(fromInclusive, toInclusive);
    const confirmNative = async () => protection?.protectedDataAvailable();
    let locked = false;
    let visibleOwner: (() => boolean) | undefined;
    let settled = false;
    let cleared = false;
    let mounted = true;
    let active: AbortController | undefined;
    let retryActive = false;
    const lane = createHealthMetricReadOwner();
    function retire(consumedRetry = false, retainVisible = false) {
      settled = consumedRetry || (retainVisible && visibleOwner !== undefined);
      if (!retainVisible) visibleOwner = undefined;
      retryActive = false;
      lane.retire();
      active = undefined;
      if (mounted)
        setState(value => retireHealthMetricRead(value, retainVisible));
    }
    async function read(
      cause: workoutTrace.WorkoutReadCause,
      expected?: RecordsWorkoutRetryOwner,
    ) {
      if (!mounted || active || locked || cleared) return;
      const commitOwner = commits.take();
      const period = recordsWorkoutPeriodForWindow(fromInclusive, toInclusive);
      if (!period) return;
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (!timeZone || (expected && expected.timeZone !== timeZone)) {
        setState({ status: 'unavailable' });
        return trace.report('route', 'failed');
      }
      const { controller: abort, current: currentRequest } = lane.begin(
        () => mounted && !locked && !cleared,
      );
      active = abort;
      retryActive = expected !== undefined;
      trace.started(cause);
      const owns = () => mounted && active === abort;
      const current = () =>
        owns() &&
        currentRequest() &&
        commits.mayDispatch(commitOwner) &&
        (!expected || AppState.currentState === 'active') &&
        Intl.DateTimeFormat().resolvedOptions().timeZone === timeZone;
      setState(refreshHealthMetricRead);
      let next: State = { status: 'unavailable' };
      let retryEpoch: ReturnType<typeof acquireWorkoutReadEpoch>;
      try {
        await executeHealthMetricRead(
          abort,
          async transportAdmitted => {
            const available = await confirmNative();
            if (!current()) return;
            if (available !== true) {
              if (!commitOwner) locked = available === false;
              return;
            }
            const database = await openRecordsWorkoutDatabase();
            if (!current()) return;
            retryEpoch = expected && acquireWorkoutReadEpoch(database);
            const sameDatabase = recordsWorkoutDatabaseOwner(database);
            const admitted = () =>
              current() &&
              sameDatabase() &&
              (!expected || retryEpoch?.current() === true);
            if (!admitted() || (expected && expected.database !== database))
              return trace.report('epoch', 'cancelled');
            if (!commits.bind(database, sameDatabase, commitOwner)) return;
            const readCohort = bindRecordsWorkoutMonthCohort(
              database,
              period,
              admitted,
            );
            const cohort = await readCohort();
            if (cohort?.length === 0) trace.report('cohort', 'empty');
            if (!cohort || !admitted()) return;
            if (
              expected &&
              !(await confirmRecordsWorkoutRetryCohort(
                expected,
                cohort,
                admitted,
                confirmNative,
              ))
            )
              return;
            if (!admitted()) return;
            let retryable = false;
            transportAdmitted();
            const value = await readWorkoutPeriodHeartRate(
              period,
              cohort,
              abort.signal,
              { timeZone },
              (reason?: unknown) => {
                retryable = isRetryableHealthMetricRead(reason);
              },
            );
            if (
              !(await settleRecordsMetricWriter(
                database,
                admitted,
                abort.signal,
              ))
            )
              return;
            if (
              expected &&
              !(await confirmRecordsWorkoutRetryCohort(
                expected,
                await readCohort(),
                admitted,
                confirmNative,
              ))
            )
              return;
            if (!admitted()) return;
            if (
              !expected &&
              retryable &&
              value.status === 'unavailable' &&
              cohort.length
            ) {
              const offer = createRecordsWorkoutRetryOwner(
                database,
                timeZone,
                cohort,
              );
              const retry = singleHealthMetricRetry(
                currentRequest,
                () => !active && AppState.currentState === 'active',
                () => read('interruptedRetry', offer),
              );
              next = {
                status: 'unavailable',
                retry: () => {
                  retry.run();
                },
              };
            } else if (value.status === 'available') {
              visibleOwner = sameDatabase;
              next = { status: 'ready', value };
            } else if (value.status === 'emptyVisible')
              next = { status: 'empty' };
          },
          externalHealthMetricReadBudget,
        );
      } catch {
      } finally {
        if (!current()) {
          if (owns())
            retire(
              expected !== undefined || (!locked && abort.signal.aborted),
              locked,
            );
        } else {
          settled = expected !== undefined || !locked;
          if (expected && !retryEpoch?.current())
            next = { status: 'unavailable' };
          setState(value =>
            settleHealthMetricRefresh(value, next, visibleOwner?.() === true),
          );
          active = undefined;
          retryActive = false;
          if (next.status !== 'unavailable' || !next.retry) lane.retire();
        }
        retryEpoch?.dispose();
      }
    }
    const unsubscribe = protection?.subscribe(event => {
      if (event.kind !== 'protectedData') return;
      if (!event.available) {
        const discardReceipt = commits.discard();
        locked = true;
        if (active) retire(retryActive || discardReceipt, true);
        else {
          lane.retire();
          setState(retireHealthMetricRetry);
        }
      } else if (locked) {
        locked = false;
        if (!settled) read('protectedRestored');
      }
    });
    const stopSource = commits.observe({
      clear: () => {
        cleared = true;
        retire();
      },
      reload: (cause, shouldRead = true) => {
        if (cause === 'sourceCommit') cleared = false;
        retire(false, cause === 'sourceCommit' && visibleOwner?.() === true);
        if (shouldRead) read(cause);
        else settled = true;
      },
    });
    read('initial');
    return () => {
      mounted = false;
      retire();
      lane.dispose();
      unsubscribe?.();
      stopSource();
    };
  }, [fromInclusive, toInclusive, refreshRevision]);
  return state;
}
