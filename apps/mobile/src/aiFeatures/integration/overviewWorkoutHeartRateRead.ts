import type { HealthObservation } from '@orot/domain';
import { importedWorkoutUUID } from '../../healthkit/workoutHeartRate';
import { fingerprint, stableJson } from './evidenceUtils';
import {
  localQueryTimestampKey,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import {
  readLocalConversationWorkoutPeriod,
  sameWorkoutPeriodMeasurements,
} from '../../healthkit/ownedWorkoutPeriodRead';
import type {
  PeriodWorkout,
  WorkoutPeriod,
} from '../../healthkit/workoutPeriodCohort';
import { loadOverviewMetricSelectionProof } from '../../routes/overview/metricSelection';
import { overviewWorkoutReadWindow } from '../../routes/overview/overviewWorkoutSnapshotRecovery';
import { supportedTypedHeartRatePeriod } from '../../healthEvidence/typedHeartRateWindow';
import {
  awaitIndependentReadSettlement,
  independentReadMutation,
} from '../../storage/protectedReadEpoch';

type ReadOwner = {
  database: SqlDatabase;
  repository: Pick<
    RecordRepository,
    'getSyncCheckpoint' | 'listHealthObservationPage'
  >;
  signal: AbortSignal;
  current(): boolean;
  confirm(): Promise<boolean>;
};

/** Normalize to the native bridge's millisecond format without widening or
 * narrowing the user's approved instants. Sub-millisecond bounds fail closed. */
export function provedWorkoutPeriod(
  approved: WorkoutPeriod,
): WorkoutPeriod | undefined {
  try {
    const fromInclusive = new Date(approved.fromInclusive).toISOString();
    const toExclusive = new Date(approved.toExclusive).toISOString();
    if (
      localQueryTimestampKey(fromInclusive) !==
        localQueryTimestampKey(approved.fromInclusive) ||
      localQueryTimestampKey(toExclusive) !==
        localQueryTimestampKey(approved.toExclusive) ||
      !supportedTypedHeartRatePeriod(fromInclusive, toExclusive)
    )
      return;
    return { fromInclusive, toExclusive };
  } catch {
    return;
  }
}

/** Read exactly the approved instants through the same native workout membership
 * and sample accumulator used by the Overview card, not its display window. */
async function readOnce(
  approved: WorkoutPeriod,
  owner: ReadOwner,
  now = new Date(),
) {
  const period = provedWorkoutPeriod(approved);
  if (!period || !owner.current() || owner.signal.aborted) return;
  const { currentWindow } = overviewWorkoutReadWindow(period, now);
  const current = () =>
    !owner.signal.aborted && owner.current() && currentWindow();
  try {
    if (!(await owner.confirm()) || !current()) return;
    const selection = await loadOverviewMetricSelectionProof(owner.repository);
    if (!selection.selection.includes('heartRate') || !current()) return;
    let cohort: readonly PeriodWorkout[] | undefined;
    const observations = new Map<string, HealthObservation>();
    const repository = {
      listHealthObservationPage: async (
        ...args: Parameters<
          ReadOwner['repository']['listHealthObservationPage']
        >
      ) => {
        const page = await owner.repository.listHealthObservationPage(...args);
        for (const row of page.records) {
          const uuid = importedWorkoutUUID(row);
          if (uuid) observations.set(uuid.toLowerCase(), row);
        }
        return page;
      },
    };
    const { result } = await readLocalConversationWorkoutPeriod(period, {
      repository,
      signal: owner.signal,
      current,
      confirm: owner.confirm,
      observeReadCohort: members => {
        cohort = members;
      },
    });
    if (result?.status !== 'available' || !cohort?.length || !current()) return;
    const records = [...cohort]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(member => observations.get(member.id));
    if (records.some(record => !record)) return;
    const dependencies = records.map(record => ({
      kind: 'health_observation' as const,
      record: record!,
    }));
    // Cards arranged during the read do not change what it returns. The checks
    // after the read compare with the setting that it ended with.
    const latest = await loadOverviewMetricSelectionProof(owner.repository);
    if (!current() || !(await owner.confirm()) || !current()) return;
    return {
      fact: {
        category: 'workout_heart_rate' as const,
        ...period,
        meanBpm: Math.trunc(result.mean),
      },
      // Keep the original count, unrounded mean and sample bounds local.
      // The displayed integer alone cannot establish continuity after edits.
      measurements: result,
      cohort: JSON.stringify(
        [...cohort].sort((a, b) => a.id.localeCompare(b.id)),
      ),
      selectionWitness: latest.witness,
      dependencies,
      dependencyRevision: stableJson(
        dependencies.map(row => fingerprint(row.record)),
      ),
    };
  } catch {
    // Storage and protection failures cannot authorize an aggregate.
    return;
  }
}

type Read = NonNullable<Awaited<ReturnType<typeof readOnce>>>;
const sameRead = (left: Read, right: Read) =>
  sameWorkoutPeriodMeasurements(left.measurements, right.measurements) &&
  left.cohort === right.cohort &&
  left.dependencyRevision === right.dependencyRevision;
const maximumReads = 4;

/** A read that no write overlapped is final. The count of writes covers the
 * whole database, also what a turn stores about itself, so an overlap refuses
 * nothing: the read runs again, and its values count once two reads in a row
 * found the same workouts and the same samples. Only an edited workout or
 * sample makes them differ. */
export async function readApprovedOverviewWorkoutHeartRate(
  approved: WorkoutPeriod,
  owner: ReadOwner,
  now = new Date(),
) {
  const { database, signal } = owner;
  let previous: Read | undefined;
  for (let reads = 0; reads < maximumReads; reads++) {
    // This also refuses a database whose last write has an unknown end.
    if (!(await awaitIndependentReadSettlement(database, undefined, signal)))
      return;
    const before = independentReadMutation(database);
    const read = await readOnce(approved, owner, now);
    if (
      !read ||
      (before !== undefined && independentReadMutation(database) === before) ||
      (previous && sameRead(previous, read))
    )
      return read;
    previous = read;
  }
}

/** Pin the approved window and retire this proof if the native membership or
 * saved configuration changes, including when the rounded BPM stays equal. */
export async function prepareApprovedOverviewWorkoutHeartRate(
  approved: WorkoutPeriod,
  owner: ReadOwner,
  now = new Date(),
) {
  const asOf = now.getTime();
  const { currentWindow } = overviewWorkoutReadWindow(undefined, now);
  const initial = await readApprovedOverviewWorkoutHeartRate(
    approved,
    owner,
    new Date(asOf),
  );
  if (!initial) return;
  let retired = false;
  const current = () =>
    !retired && !owner.signal.aborted && currentWindow() && owner.current();
  return {
    fact: initial.fact,
    dependencies: initial.dependencies,
    revisionInput: stableJson([
      initial.fact,
      initial.measurements.membershipRevision,
      initial.selectionWitness,
      initial.cohort,
      initial.dependencyRevision,
    ]),
    /** A final recipient await may outlive the native generation used for the read. */
    async confirmProtection() {
      if (!current()) return false;
      try {
        if ((await owner.confirm()) && current()) return true;
      } catch {
        // A failed generation probe cannot authorize release.
      }
      retired = true;
      return false;
    },
    async revalidate(demand: AbortSignal) {
      if (retired || demand.aborted || owner.signal.aborted) return false;
      const attempt = new AbortController();
      const cancel = () => attempt.abort();
      owner.signal.addEventListener('abort', cancel, { once: true });
      demand.addEventListener('abort', cancel, { once: true });
      try {
        const fresh = await readApprovedOverviewWorkoutHeartRate(
          approved,
          { ...owner, signal: attempt.signal },
          new Date(asOf),
        );
        retired =
          retired ||
          !fresh ||
          attempt.signal.aborted ||
          fresh.selectionWitness !== initial.selectionWitness ||
          !sameRead(initial, fresh);
        return !retired;
      } finally {
        owner.signal.removeEventListener('abort', cancel);
        demand.removeEventListener('abort', cancel);
      }
    },
  };
}
