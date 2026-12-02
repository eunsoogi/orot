import type { HealthObservation } from '@orot/domain';
import { importedWorkoutUUID } from '../../healthkit/workoutHeartRate';
import { fingerprint, stableJson } from './evidenceUtils';
import {
  localQueryTimestampKey,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { readLocalConversationWorkoutPeriod } from '../../healthkit/ownedWorkoutPeriodRead';
import type {
  PeriodWorkout,
  WorkoutPeriod,
} from '../../healthkit/workoutPeriodCohort';
import { loadOverviewMetricSelectionProof } from '../../routes/overview/metricSelection';
import { overviewWorkoutReadWindow } from '../../routes/overview/overviewWorkoutSnapshotRecovery';
import { acquireWorkoutReadEpoch } from '../../storage/protectedReadEpoch';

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

/** Use the card's local window, but require the stronger native cohort proof
 * before a protected conversation read can return a workout aggregate. */
export async function readApprovedOverviewWorkoutHeartRate(
  approved: WorkoutPeriod,
  owner: ReadOwner,
  now = new Date(),
) {
  const { period, currentWindow } = overviewWorkoutReadWindow(undefined, now);
  if (
    !owner.current() ||
    owner.signal.aborted ||
    !(
      localQueryTimestampKey(approved.fromInclusive) <=
      localQueryTimestampKey(period.fromInclusive)
    ) ||
    !(
      localQueryTimestampKey(approved.toExclusive) >=
      localQueryTimestampKey(period.toExclusive)
    )
  )
    return;
  const epoch = acquireWorkoutReadEpoch(owner.database);
  if (!epoch) return;
  const current = () =>
    !owner.signal.aborted &&
    owner.current() &&
    currentWindow() &&
    epoch.current();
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
    const latest = await loadOverviewMetricSelectionProof(owner.repository);
    if (
      latest.witness !== selection.witness ||
      !latest.selection.includes('heartRate') ||
      !current() ||
      !(await owner.confirm()) ||
      !current()
    )
      return;
    return {
      fact: {
        category: 'workout_heart_rate' as const,
        ...period,
        meanBpm: Math.trunc(result.mean),
      },
      membershipRevision: result.membershipRevision,
      cohort: JSON.stringify(
        [...cohort].sort((a, b) => a.id.localeCompare(b.id)),
      ),
      selectionWitness: selection.witness,
      dependencies,
      dependencyRevision: stableJson(
        dependencies.map(row => fingerprint(row.record)),
      ),
    };
  } catch {
    // Storage and protection failures cannot authorize an aggregate.
    return;
  } finally {
    epoch.dispose();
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
      initial.membershipRevision,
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
          fresh.membershipRevision !== initial.membershipRevision ||
          fresh.cohort !== initial.cohort ||
          fresh.dependencyRevision !== initial.dependencyRevision ||
          fresh.fact.fromInclusive !== initial.fact.fromInclusive ||
          fresh.fact.toExclusive !== initial.fact.toExclusive ||
          fresh.fact.meanBpm !== initial.fact.meanBpm;
        return !retired;
      } finally {
        owner.signal.removeEventListener('abort', cancel);
        demand.removeEventListener('abort', cancel);
      }
    },
  };
}
