import type { HealthObservationMonthWindow } from '@orot/storage';
import { createRecordRepository } from '@orot/storage';
import { useLayoutEffect, useState } from 'react';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import {
  awaitIndependentReadSettlement,
  hasPendingWorkoutMetadata,
} from '../storage/protectedReadEpoch';
import {
  subscribeOverviewHeartRateImportCommitted,
  subscribeWorkoutImportCommitted,
} from './workoutImportEvents';
import * as workoutTrace from './workoutReadDiagnostics';
import { loadWorkoutPeriodCohort } from './workoutPeriodCohort';
import {
  readWorkoutPeriodHeartRate,
  type WorkoutPeriodResult,
} from './workoutPeriodNativeRead';
type State = WorkoutPeriodResult | { status: 'reading' };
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
    let locked = false;
    let settled = false;
    let cleared = false;
    let mounted = true;
    let active: AbortController | undefined;
    function retire() {
      settled = false;
      active?.abort();
      active = undefined;
      if (mounted) setState({ status: 'unavailable' });
    }
    async function read(cause: workoutTrace.WorkoutReadCause) {
      if (!mounted || active || locked || cleared) return;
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
        Intl.DateTimeFormat().resolvedOptions().timeZone === timeZone;
      setState({ status: 'reading' });
      let next: State = { status: 'unavailable' };
      try {
        // A selection can mount after the lock event was delivered.
        const available = await protection?.protectedDataAvailable();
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
        const admitted = () =>
          current() && storage.isCurrentLocalAgentMemoryDatabase(database);
        if (!admitted()) return trace.report('epoch', 'cancelled');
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
        if (!cohort || !admitted()) return;
        const value = await readWorkoutPeriodHeartRate(
          period,
          cohort,
          abort.signal,
          { timeZone },
        );
        while (admitted() && hasPendingWorkoutMetadata(database)) {
          if (!(await awaitWriter())) return;
        }
        if (admitted()) next = value;
      } catch {
        // An unreadable sample set is unavailable, not zero.
      } finally {
        if (!current()) {
          if (owns()) retire();
        } else {
          settled = !locked;
          setState(next);
          active = undefined;
          abort.abort();
        }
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
        if (active) retire();
      } else if (locked) {
        locked = false;
        if (!settled) read('protectedRestored');
      }
    });
    // Trust only facts supplied by this commit, including intermediate
    // edits. An unscoped deletion or an unknown ID requires a fresh cohort.
    const remove = subscribeLocalSourceDeletion((_origin, ids) => {
      const records = sourceDeletionDetailsInDispatch()?.records;
      if (
        ids &&
        records &&
        [...ids].every(id => {
          const row = records.get(id);
          return (
            row &&
            [row, ...(row.later ?? [])].every(
              version =>
                version.kind === 'health_observation' &&
                (version.concept === 'step_count' ||
                  version.concept === 'body_mass'),
            )
          );
        })
      )
        return;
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
