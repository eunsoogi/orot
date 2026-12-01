import { fingerprintConsentSnapshot } from '../../agent/execution/consentFingerprint';
import type { readSelectedOverviewWorkoutDurationEvidence } from '../../routes/overview/selectedOverviewWorkoutDurationEvidence';
import { fingerprint, stableJson } from './evidenceUtils';

type Source = NonNullable<
  Awaited<ReturnType<typeof readSelectedOverviewWorkoutDurationEvidence>>
>;
type Input = {
  read(asOf: Date, signal: AbortSignal): Promise<Source | undefined>;
  signal: AbortSignal;
  owner: { current(): boolean; protectedDataAvailable(): Promise<boolean> };
};

type WorkoutDurationReceipt = Readonly<{
  kind: 'overview_workout_duration';
  version: 1;
  asOf: string;
  revision: string;
}>;

/** Workout duration receipts cannot alias another selected metric or a broad period. */
export function decodeOverviewWorkoutDurationReceipt(
  value: unknown,
): WorkoutDurationReceipt | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (
    v.kind !== 'overview_workout_duration' ||
    v.version !== 1 ||
    Object.keys(v).length !== 4 ||
    typeof v.asOf !== 'string' ||
    typeof v.revision !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/.test(v.revision)
  )
    return;
  const asOf = new Date(v.asOf);
  if (!Number.isFinite(asOf.getTime()) || asOf.toISOString() !== v.asOf) return;
  return Object.freeze({
    kind: 'overview_workout_duration',
    version: 1,
    asOf: v.asOf,
    revision: v.revision,
  });
}

/** Rebuild the exact selected workout duration under the current protected owner; rows
 * and the rich source stay local. A witnessed loss permanently retires use. */
export async function prepareOverviewWorkoutDurationFact(
  input: Input & { asOf: Date },
) {
  const { owner, signal, read } = input;
  if (!Number.isFinite(input.asOf.getTime())) return;
  const asOf = input.asOf.toISOString();
  const current = (demand: AbortSignal) =>
    !signal.aborted && !demand.aborted && owner.current() === true;
  const protectedCurrent = async (demand: AbortSignal) =>
    current(demand) &&
    (await owner.protectedDataAvailable()) === true &&
    current(demand);
  const project = async (demand: AbortSignal) => {
    try {
      if (!(await protectedCurrent(demand))) return;
      const projected = await read(new Date(asOf), demand);
      if (!projected || !(await protectedCurrent(demand))) return;
      const { selectionWitness, dependencies, fact } = projected;
      const digest = await fingerprintConsentSnapshot(
        stableJson({
          asOf,
          selectionWitness,
          dependencies: dependencies.map(row => ({
            id: row.record.id,
            revision: fingerprint(row.record),
          })),
          fact,
        }),
      );
      if (!(await protectedCurrent(demand))) return;
      const retained = decodeOverviewWorkoutDurationReceipt({
        kind: 'overview_workout_duration',
        version: 1,
        asOf,
        revision: 'sha256:' + digest,
      });
      return (
        retained && {
          retained,
          fact,
          observations: dependencies,
        }
      );
    } catch {
      // Unknown protection, timestamp or source identity never becomes a fact.
    }
  };
  const initial = await project(signal);
  if (!initial) return;
  let retired = false;
  return {
    ...initial,
    async revalidate(demand: AbortSignal) {
      if (retired) return false;
      const fresh = await project(demand);
      if (fresh?.retained.revision !== initial.retained.revision)
        retired = true;
      return !retired;
    },
  };
}

export async function restoreOverviewWorkoutDurationFact(
  value: unknown,
  input: Input & { now?: () => number },
) {
  const receipt = decodeOverviewWorkoutDurationReceipt(value);
  if (!receipt) return;
  const asOf = new Date(receipt.asOf);
  if (asOf.getTime() > (input.now ?? Date.now)()) return;
  const fresh = await prepareOverviewWorkoutDurationFact({ ...input, asOf });
  if (fresh?.retained.revision === receipt.revision) return fresh;
}
