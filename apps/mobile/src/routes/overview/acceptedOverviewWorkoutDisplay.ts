import type { RecordRepository, SqlDatabase } from '@orot/storage';
import {
  loadWorkoutPeriodCohort,
  type PeriodWorkout,
  type WorkoutPeriod,
} from '../../healthkit/workoutPeriodCohort';
import { acquireWorkoutReadEpoch } from '../../storage/protectedReadEpoch';
import { loadOverviewMetricSelectionProof } from './metricSelection';
import type { OverviewWorkoutReadOwner } from './overviewWorkoutForeground';
import { overviewWorkoutCohortFence } from './overviewWorkoutSnapshotRecovery';

/** A broad SQLite write is not a request to reload an already admitted display.
 * Before reusing it on return, freshly prove the exact source selection and
 * complete workout cohort. The guarded native producer still authorizes all new data.
 */
export function bindAcceptedOverviewWorkoutDisplay(input: {
  target: OverviewWorkoutReadOwner;
  database: SqlDatabase;
  repository: RecordRepository;
  period: WorkoutPeriod;
  ownsScope: () => boolean;
  awaitWriter: () => Promise<boolean>;
  confirm: () => Promise<boolean>;
  admitted: () => boolean;
  cohort: () => readonly PeriodWorkout[] | undefined;
}) {
  const {
    target,
    database,
    repository,
    period,
    ownsScope,
    awaitWriter,
    confirm,
    admitted,
    cohort,
  } = input;
  let witness: string | null | undefined;
  let originalVersion: number | undefined;
  async function localDataVersion() {
    const result = await database.execute('PRAGMA data_version');
    const value = result.rows[0]?.data_version;
    return result.rows.length === 1 &&
      typeof value === 'number' &&
      Number.isSafeInteger(value)
      ? value
      : undefined;
  }
  target.ownsDisplay = () => target.settled === true && ownsScope();
  target.revalidateDisplay = async () => {
    const original = cohort();
    if (!target.ownsDisplay?.() || witness === undefined || !original)
      return 'unavailable';
    if (originalVersion === undefined) return 'unavailable';
    const version = await localDataVersion();
    if (version === undefined || !target.ownsDisplay()) return 'unavailable';
    // A known external commit retires this snapshot, not the feature. Only a
    // new protected read can publish a fresh value; do not reuse native data.
    if (version !== originalVersion) return 'changed';
    if (admitted()) return 'unchanged';
    if (!(await awaitWriter()) || !target.ownsDisplay()) return 'unavailable';
    const fresh = acquireWorkoutReadEpoch(database);
    if (!fresh) return 'unavailable';
    const current = () => !!target.ownsDisplay?.() && fresh.current();
    let adopted = false;
    try {
      const selection = await loadOverviewMetricSelectionProof(repository);
      if (!current()) return 'unavailable';
      // No proof admits a new selection or a different/native-owned source.
      if (!selection.selection.includes('heartRate')) return 'changed';
      if (selection.witness !== witness) return 'changed';
      const reread = await loadWorkoutPeriodCohort(repository, period, current);
      if (!reread || !current() || !(await confirm()) || !current())
        return 'unavailable';
      const after = await localDataVersion();
      if (after === undefined || !current()) return 'unavailable';
      if (after !== version) return 'changed';
      if (!overviewWorkoutCohortFence(original).admit(reread)) return 'changed';
      target.epoch?.dispose();
      target.epoch = fresh;
      adopted = true;
      return 'unchanged';
    } finally {
      if (!adopted) fresh.dispose();
    }
  };
  return {
    async observeSelection(next: string | null) {
      witness = next;
      originalVersion = await localDataVersion();
    },
  };
}

/** A failed protection call cannot establish denial or authorize another read.
 * The mounted parent may retain the original display while its owner is valid.
 */
export function revalidateAcceptedOverviewWorkout(
  target: OverviewWorkoutReadOwner,
  liveOwner: () => boolean,
  confirm: () => Promise<boolean>,
) {
  return async () => {
    if (!liveOwner()) return 'retired';
    const protection = await confirm().catch(() => undefined);
    if (!liveOwner()) return 'retired';
    if (protection === undefined && target.epoch?.current())
      return 'protection-unconfirmed';
    const verdict = protection
      ? ((await target.revalidateDisplay?.()) ?? 'unavailable')
      : 'unavailable';
    return liveOwner() ? verdict : 'retired';
  };
}
