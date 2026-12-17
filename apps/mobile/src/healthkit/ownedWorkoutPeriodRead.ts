import { workoutReadDiagnostics } from './workoutReadDiagnostics';
import type { RecordRepository } from '@orot/storage';
import {
  loadWorkoutPeriodCohort,
  type WorkoutPeriod,
  type PeriodWorkout,
} from './workoutPeriodCohort';
import {
  readWorkoutPeriodHeartRate,
  type WorkoutPeriodResult,
  type WorkoutBridgeRetryCause,
} from './workoutPeriodNativeRead';

type Owner = Readonly<{
  repository: Pick<RecordRepository, 'listHealthObservationPage'>;
  signal: AbortSignal;
  current(): boolean;
  confirm(): Promise<boolean>;
  waitForOwner?: () => Promise<boolean> | undefined;
  observeReadCohort?(cohort: readonly PeriodWorkout[]): void;
  admitNativeCohort?(cohort: readonly PeriodWorkout[]): boolean;
}>;
const trace = workoutReadDiagnostics('shared');
type Available = Extract<WorkoutPeriodResult, { status: 'available' }>;

/** Both the protected SQL cohort and HealthKit membership must be proved in
 * this owner lifetime. The returned witness is local-only, not a dispatch grant. */
export async function readOwnedWorkoutPeriod(
  period: WorkoutPeriod,
  owner: Owner,
  requireVisiblePeriodMatch = false,
) {
  const scope = Object.freeze({ ...period });
  let nativeUnavailable = false;
  let transientBridgeFailure: WorkoutBridgeRetryCause | undefined;
  type OwnedRead = { result: WorkoutPeriodResult; cohortKey?: string };
  const read = async (): Promise<OwnedRead | undefined> => {
    const current = () => !owner.signal.aborted && owner.current();
    try {
      const cohort = await trace.observe(
        'cohort',
        () => loadWorkoutPeriodCohort(owner.repository, scope, current),
        current,
      );
      const cohortKey =
        requireVisiblePeriodMatch && cohort
          ? exactCohortKey(cohort)
          : undefined;
      if (cohort?.length === 0) trace.report('cohort', 'empty');
      // Preserve the exact cohort for one caller-owned local reacquisition.
      // It is not native admission; protection and currentness still follow.
      if (cohort && current()) owner.observeReadCohort?.(cohort);
      if (
        !cohort ||
        !current() ||
        !(await trace.observe('reproof', owner.confirm, current)) ||
        !current()
      )
        return undefined;
      if (owner.admitNativeCohort?.(cohort) === false) {
        trace.report('cohort', 'failed');
        return undefined;
      }
      // The optional local consumer guard cannot replace either source reproof.
      if (!current()) return undefined;
      const result = await readWorkoutPeriodHeartRate(
        scope,
        cohort,
        owner.signal,
        requireVisiblePeriodMatch
          ? { requireVisiblePeriodMatch: true }
          : undefined,
        cause => {
          transientBridgeFailure = cause;
        },
      );
      // Settlement may be superseded, but an actual native rejection is not a writer wait.
      nativeUnavailable = result.status === 'unavailable';
      // A retained output still needs its original epoch and a fresh native
      // proof. A temporary scheduler fence is not an epoch replacement.
      if (!nativeUnavailable && !current()) {
        const pending = owner.waitForOwner?.();
        if (pending) await pending;
      }
      if (cohortKey !== undefined && result.status === 'available') {
        // The native digest attests HealthKit participants; it cannot attest
        // the original protected SQL membership across the native await.
        if (!current()) return;
        const settled = await loadWorkoutPeriodCohort(
          owner.repository,
          scope,
          current,
        );
        if (!settled || exactCohortKey(settled) !== cohortKey) return;
      }
      if (!current()) {
        trace.report('finalproof', 'cancelled');
        return undefined;
      }
      return (await trace.observe(
        'finalproof',
        () => owner.confirm(),
        current,
      )) && current()
        ? { result, cohortKey }
        : undefined;
    } catch {
      return undefined;
    }
  };
  const produced = await read();
  const result = produced && Object.freeze(produced.result);
  const reprove = async (): Promise<boolean> => {
    if (result?.status !== 'available') return false;
    const next = await read();
    return (
      next?.result.status === 'available' &&
      produced?.cohortKey === next.cohortKey &&
      sameWorkoutPeriodMeasurements(result, next.result) &&
      !owner.signal.aborted &&
      owner.current()
    );
  };
  return {
    result,
    reprove,
    nativeUnavailable,
    transientBridgeFailure,
  };
}

/** Conversation requires a complete match against the visible native cohort.
 * Dispatch still requires the current turn's consent and source validation. */
export function readLocalConversationWorkoutPeriod(
  period: WorkoutPeriod,
  owner: Owner,
) {
  return readOwnedWorkoutPeriod(period, owner, true);
}

export function sameWorkoutPeriodMeasurements(
  left: Available,
  right: Available,
): boolean {
  // An equal aggregate alone cannot prove the same measurements. Conversely,
  // every provider-facing numeric field would also require exact agreement.
  return (
    left.membershipRevision === right.membershipRevision &&
    left.fromInclusive === right.fromInclusive &&
    left.toExclusive === right.toExclusive &&
    left.firstSampleAtMs === right.firstSampleAtMs &&
    left.lastSampleAtMs === right.lastSampleAtMs &&
    left.sampleCount === right.sampleCount &&
    left.minimum === right.minimum &&
    left.mean === right.mean &&
    left.maximum === right.maximum
  );
}

/** UUIDs are unique in a complete cohort; compare exact source/time bytes in
 * stable UUID order, without converting to millisecond-rounded timestamps. */
function exactCohortKey(cohort: readonly PeriodWorkout[]) {
  return JSON.stringify(
    [...cohort]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map(({ id, start, end, sourceBundle }) => [
        id,
        start,
        end,
        sourceBundle,
      ]),
  );
}
