import type { SqlDatabase } from '@orot/storage';
import { createRecordRepository } from '@orot/storage';
import type { NavigationContext } from '@react-navigation/native';
import type { ContextType } from 'react';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { acquireWorkoutReadEpoch } from '../storage/protectedReadEpoch';
import {
  loadWorkoutPeriodCohort,
  type PeriodWorkout,
  type WorkoutPeriod,
} from './workoutPeriodCohort';
import type { WorkoutReadCause } from './workoutReadDiagnostics';
import type { WorkoutPeriodResult } from './workoutPeriodNativeRead';

export type RecordsWorkoutMonthReceipt = {
  readonly state: WorkoutPeriodResult;
  readonly confirm: () => Promise<boolean>;
  readonly revalidate: () => Promise<
    'unchanged' | 'changed' | 'unavailable' | 'retired'
  >;
};

export async function recordsWorkoutDataVersion(database: SqlDatabase) {
  const { rows } = await database.execute('PRAGMA data_version');
  const version = rows[0]?.data_version;
  return rows.length === 1 &&
    typeof version === 'number' &&
    Number.isSafeInteger(version)
    ? version
    : undefined;
}

export function createRecordsWorkoutMonthProof(input: {
  database: SqlDatabase;
  period: WorkoutPeriod;
  cohort: readonly PeriodWorkout[];
  version: number;
  current: () => boolean;
  epochCurrent: () => boolean;
  awaitWriter: () => Promise<boolean>;
  confirm: () => Promise<boolean>;
  adopt: (
    next: NonNullable<ReturnType<typeof acquireWorkoutReadEpoch>>,
  ) => void;
}): RecordsWorkoutMonthReceipt['revalidate'] {
  const { database, cohort, period, version, current, confirm } = input;
  const original = new Map(cohort.map(row => [row.id, row]));
  return async () => {
    if (!current()) return 'retired';
    const before = await recordsWorkoutDataVersion(database);
    if (!current()) return 'retired';
    if (before === undefined) return 'unavailable';
    if (before !== version) return 'changed';
    if (input.epochCurrent()) return 'unchanged';
    if (!(await input.awaitWriter()) || !current()) return 'unavailable';
    const owner = acquireWorkoutReadEpoch(database);
    if (!owner) return 'unavailable';
    const admitted = () => current() && owner.current();
    let adopted = false;
    try {
      const next = await loadWorkoutPeriodCohort(
        createRecordRepository(database),
        period,
        admitted,
      );
      if (!next || !admitted() || !(await confirm()) || !admitted())
        return 'unavailable';
      const after = await recordsWorkoutDataVersion(database);
      if (after === undefined || !admitted()) return 'unavailable';
      if (
        after !== before ||
        next.length !== original.size ||
        next.some(row => {
          const prior = original.get(row.id);
          return (
            !prior ||
            prior.start !== row.start ||
            prior.end !== row.end ||
            prior.sourceBundle !== row.sourceBundle
          );
        })
      )
        return 'changed';
      input.adopt(owner);
      adopted = true;
      return 'unchanged';
    } finally {
      if (!adopted) owner.dispose();
    }
  };
}

/** Navigation visibility is not a source change. Resume with an exact receipt,
 * while a real deletion/topology change or lock remains fail closed. */
export function bindRecordsWorkoutMonthVisibility(input: {
  navigation: ContextType<typeof NavigationContext>;
  snapshot: () => RecordsWorkoutMonthReceipt | undefined;
  visible: () => boolean;
  retire: () => void;
  hide: () => void;
  publish: (state: WorkoutPeriodResult) => void;
  read: (cause: WorkoutReadCause) => Promise<void>;
}) {
  const { navigation, snapshot, visible, retire, hide, publish, read } = input;
  let pending: RecordsWorkoutMonthReceipt | undefined;
  async function refocus(cause: WorkoutReadCause) {
    if (!visible()) return;
    const receipt = snapshot();
    if (!receipt) return read(cause);
    if (pending === receipt) return;
    pending = receipt;
    try {
      if (!(await receipt.confirm()) || snapshot() !== receipt || !visible())
        return;
      const result = await receipt.revalidate();
      if (snapshot() !== receipt || !visible()) return;
      if (result === 'unchanged') publish(receipt.state);
      else {
        retire();
        if (result === 'changed') await read('sourceOwnerInvalid');
      }
    } catch {
      if (snapshot() === receipt && visible()) retire();
    } finally {
      if (pending === receipt) pending = undefined;
    }
  }
  let protectionRestored: (() => void) | undefined;
  try {
    protectionRestored = conversationExecutionNative()?.subscribe(event => {
      if (event.kind === 'protectedData' && event.available)
        read('protectedRestored');
    });
  } catch {
    // The per-request guard is still mandatory.
  }
  const visibility = AppState.addEventListener('change', phase => {
    if (phase === 'active') refocus('appForegroundUnowned');
    else if (!snapshot() || (phase !== 'inactive' && phase !== 'background'))
      retire();
  });
  const focus = navigation?.addListener('focus', () =>
    refocus('navigationFocus'),
  );
  const blur = navigation?.addListener('blur', () => {
    if (snapshot()) hide();
    else retire();
  });
  return () => {
    visibility.remove();
    protectionRestored?.();
    focus?.();
    blur?.();
  };
}
