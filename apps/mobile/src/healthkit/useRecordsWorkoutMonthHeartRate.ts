import type { HealthObservationMonthWindow } from '@orot/storage';
import { AppState } from 'react-native';
import { useLayoutEffect, useState } from 'react';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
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
import {
  bindRecordsWorkoutMonthCohort,
  confirmRecordsWorkoutRetryCohort,
  createRecordsWorkoutRetryOwner,
  type RecordsWorkoutRetryOwner,
  recordsWorkoutPeriodForWindow,
  isUnrelatedRecordsWorkoutDeletion,
} from './recordsWorkoutMonthScope';
import {
  readWorkoutPeriodHeartRate,
  type WorkoutPeriodResult,
} from './workoutPeriodNativeRead';
type State =
  | WorkoutPeriodResult
  | { status: 'reading' }
  | { status: 'retryable'; retry(): void };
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
  const [state, setState] = useState<State>({ status: 'unavailable' });
  useLayoutEffect(() => {
    const protection = conversationExecutionNative();
    const confirmNative = async () => protection?.protectedDataAvailable();
    let locked = false;
    let settled = false;
    let cleared = false;
    let mounted = true;
    let active: AbortController | undefined;
    let retryActive = false;
    let retryOwner: RecordsWorkoutRetryOwner | undefined;
    function retire(consumedRetry = false) {
      settled = consumedRetry;
      retryOwner = undefined;
      retryActive = false;
      active?.abort();
      active = undefined;
      if (mounted) setState({ status: 'unavailable' });
    }
    function retryOnce(expected: RecordsWorkoutRetryOwner) {
      if (
        !mounted ||
        active ||
        locked ||
        cleared ||
        AppState.currentState !== 'active' ||
        retryOwner !== expected
      )
        return;
      retryOwner = undefined;
      read('interruptedRetry', expected);
    }
    async function read(
      cause: workoutTrace.WorkoutReadCause,
      expected?: RecordsWorkoutRetryOwner,
    ) {
      if (!mounted || active || locked || cleared) return;
      trace.report('route', 'started');
      const period = recordsWorkoutPeriodForWindow(fromInclusive, toInclusive);
      if (!period) return;
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (!timeZone || (expected && expected.timeZone !== timeZone)) {
        setState({ status: 'unavailable' });
        return trace.report('route', 'failed');
      }
      const abort = new AbortController();
      active = abort;
      retryActive = expected !== undefined;
      trace.started(cause);
      const owns = () => mounted && active === abort;
      const current = () =>
        owns() &&
        !abort.signal.aborted &&
        (!expected || AppState.currentState === 'active') &&
        Intl.DateTimeFormat().resolvedOptions().timeZone === timeZone;
      setState({ status: 'reading' });
      let next: State = { status: 'unavailable' };
      let retryEpoch: ReturnType<typeof acquireWorkoutReadEpoch>;
      try {
        // A selection can mount after the lock event was delivered.
        const available = await confirmNative();
        if (!current()) return;
        if (available !== true) {
          locked = available === false;
          return;
        }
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
        // Protection loss retires the owner below. Unrelated writes,
        // such as Conversation tool events, neither delay nor discard it;
        // workout imports, deletions and clears arrive as events below.
        retryEpoch = expected && acquireWorkoutReadEpoch(database);
        const admitted = () =>
          current() &&
          storage.isCurrentLocalAgentMemoryDatabase(database) &&
          (!expected || retryEpoch?.current() === true);
        if (!admitted() || (expected && expected.database !== database))
          return trace.report('epoch', 'cancelled');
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
        let retryable = false;
        const value = await readWorkoutPeriodHeartRate(
          period,
          cohort,
          abort.signal,
          { timeZone },
          (reason?: unknown) => {
            // An untyped bridge exception or an access refusal is not a
            // recoverable native timeout, even though both are unavailable.
            retryable = reason === 'busy' || reason === 'timeout';
          },
        );
        while (admitted() && hasPendingWorkoutMetadata(database)) {
          if (!(await awaitWriter())) return;
        }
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
          retryOwner = offer;
          next = { status: 'retryable', retry: () => retryOnce(offer) };
        } else next = value;
      } catch {
        // An unreadable sample set is unavailable, not zero.
      } finally {
        if (!current()) {
          if (owns()) retire(expected !== undefined);
        } else {
          settled = expected !== undefined || !locked;
          if (expected && !retryEpoch?.current())
            next = { status: 'unavailable' };
          setState(next);
          active = undefined;
          retryActive = false;
          abort.abort();
        }
        retryEpoch?.dispose();
      }
    }
    const clear = subscribeLocalDataClear(() => {
      cleared = true;
      retire();
    });
    const unsubscribe = protection?.subscribe(event => {
      if (event.kind !== 'protectedData') return;
      if (!event.available) {
        // OS lock gates new reads but does not revoke a settled month.
        locked = true;
        // Resume unfinished initial loads, not an interrupted single-use Retry.
        if (active) retire(retryActive);
      } else if (locked) {
        locked = false;
        if (!settled) read('protectedRestored');
      }
    });
    const remove = subscribeLocalSourceDeletion((_origin, ids) => {
      if (isUnrelatedRecordsWorkoutDeletion(ids)) return;
      retire();
      read('sourceOwnerInvalid');
    });
    const sourceCommitted = () => {
      cleared = false;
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
      unsubscribe?.();
      clear();
      remove();
      importCommitted();
      heartCommitted();
    };
  }, [fromInclusive, toInclusive]);
  return state;
}
