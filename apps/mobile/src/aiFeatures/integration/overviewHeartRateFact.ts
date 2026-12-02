import { fingerprintConsentSnapshot } from '../../agent/execution/consentFingerprint';
import type {
  OverviewHeartRateCategory,
  readSelectedOverviewHeartRate,
} from '../../routes/overview/selectedOverviewHeartRate';
import { fingerprint, stableJson } from './evidenceUtils';

type Source = NonNullable<
  Awaited<ReturnType<typeof readSelectedOverviewHeartRate>>
>;
type Input = {
  read(asOf: Date, signal: AbortSignal): Promise<Source | undefined>;
  signal: AbortSignal;
  owner: { current(): boolean; protectedDataAvailable(): Promise<boolean> };
};

type HeartRateReceipt = Readonly<{
  kind: 'overview_heart_rate';
  version: 1;
  asOf: string;
  revision: string;
  category?: 'resting_heart_rate' | 'walking_heart_rate_average';
}>;

/** Heart rate receipts cannot alias another selected metric or a broad period. */
export function decodeOverviewHeartRateReceipt(
  value: unknown,
): HeartRateReceipt | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (
    v.kind !== 'overview_heart_rate' ||
    v.version !== 1 ||
    Object.keys(v).length !== (v.category === undefined ? 4 : 5) ||
    (v.category !== undefined &&
      v.category !== 'resting_heart_rate' &&
      v.category !== 'walking_heart_rate_average') ||
    typeof v.asOf !== 'string' ||
    typeof v.revision !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/.test(v.revision)
  )
    return;
  const asOf = new Date(v.asOf);
  if (!Number.isFinite(asOf.getTime()) || asOf.toISOString() !== v.asOf) return;
  return Object.freeze({
    kind: 'overview_heart_rate',
    version: 1,
    asOf: v.asOf,
    ...(v.category ? { category: v.category } : {}),
    revision: v.revision,
  });
}

/** Rebuild the exact selected heart rate under the current protected owner; rows
 * and the rich source stay local. A witnessed loss permanently retires use. */
export async function prepareOverviewHeartRateFact(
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
      const { selectionWitness, observations, fact, interval } = projected;
      const digest = await fingerprintConsentSnapshot(
        stableJson({
          asOf,
          selectionWitness,
          dependencies: observations.map(row => ({
            id: row.record.id,
            revision: fingerprint(row.record),
          })),
          fact,
          interval,
        }),
      );
      if (!(await protectedCurrent(demand))) return;
      const retained = decodeOverviewHeartRateReceipt({
        kind: 'overview_heart_rate',
        version: 1,
        asOf,
        revision: 'sha256:' + digest,
        ...(fact.metric !== 'heart_rate' ? { category: fact.metric } : {}),
      });
      return (
        retained && {
          retained,
          fact,
          interval,
          observations,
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

export async function restoreOverviewHeartRateFact(
  value: unknown,
  input: Input & { now?: () => number },
) {
  const receipt = decodeOverviewHeartRateReceipt(value);
  if (!receipt) return;
  const asOf = new Date(receipt.asOf);
  if (asOf.getTime() > (input.now ?? Date.now)()) return;
  const fresh = await prepareOverviewHeartRateFact({ ...input, asOf });
  if (fresh?.retained.revision === receipt.revision) return fresh;
}

/** Bind the original category to the same protected owner on live and restored reads. */
export function overviewHeartRateSources(
  owner: (
    signal: AbortSignal,
    active: () => boolean,
    category?: OverviewHeartRateCategory,
  ) => Input | undefined,
) {
  return {
    async readOverviewHeartRateSource(
      signal: AbortSignal,
      active: () => boolean,
      category?: OverviewHeartRateCategory,
    ) {
      const admitted = owner(signal, active, category);
      return (
        admitted &&
        prepareOverviewHeartRateFact({ ...admitted, asOf: new Date() })
      );
    },
    async restoreOverviewHeartRateSource(
      receipt: unknown,
      signal: AbortSignal,
    ) {
      const decoded = decodeOverviewHeartRateReceipt(receipt);
      const admitted = decoded && owner(signal, () => true, decoded.category);
      return admitted && restoreOverviewHeartRateFact(receipt, admitted);
    },
  };
}
