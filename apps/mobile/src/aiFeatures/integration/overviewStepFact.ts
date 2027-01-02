import { fingerprintConsentSnapshot } from '../../agent/execution/consentFingerprint';
import { fingerprint, stableJson } from './evidenceUtils';
import { readableMaterialText } from './materialValues';
import { decodeRetainedOverviewStepFact } from './retainedOverviewStepFact';
import type { readSelectedOverviewStepEvidence } from '../../routes/overview/selectedOverviewStepEvidence';

type Source = NonNullable<
  Awaited<ReturnType<typeof readSelectedOverviewStepEvidence>>
>;

export type OverviewStepFact = Readonly<{
  metric: 'steps';
  statistic: 'selected_sensor_recorded_daily_sum';
  date: string;
  count: number;
  partial: boolean;
}>;

async function project(source: Source) {
  const { metric, period, selectionWitness, matchedSeries, observations } =
    source;
  const day = metric.days.find(
    candidate => candidate.date === metric.latest.date,
  );
  const value = metric.latest.value;
  if (
    metric.metric !== 'steps' ||
    metric.unit !== 'count' ||
    !day ||
    day.value !== value ||
    !Number.isFinite(value) ||
    value < 0 ||
    !Number.isSafeInteger(Math.round(value))
  )
    return;
  // Match the stock widget's integer rendering, without leaking its display
  // caption, the tracker label, the internal preference row or other facts.
  const fact: OverviewStepFact = Object.freeze({
    metric: 'steps',
    statistic: 'selected_sensor_recorded_daily_sum',
    date: metric.latest.date,
    count: Math.round(value),
    partial: day.partial,
  });
  const stamp = stableJson({
    selectionWitness,
    matchedSeries,
    dependencies: observations.map(row => ({
      id: row.record.id,
      revision: fingerprint(row.record),
    })),
    projectionDate: metric.latest.date,
    measurementTime: metric.measuredAt,
    timeZone: metric.timeZone,
    fact,
    mutationGeneration: period.mutationGeneration,
    deletionGeneration: period.deletionGeneration,
  });
  const digest = await fingerprintConsentSnapshot(stamp);
  if (!/^[0-9a-f]{64}$/.test(digest)) return;
  return { fact, revision: 'sha256:' + digest, observations };
}

/** Bind one narrow result to an app-owned role and sticky native protection.
 * The reader must use the exact guarded stock chart and period transaction.
 * Neither the local provenance report nor raw revision fields are outbound. */
type ScopedStepRead = {
  read: (asOf: Date, signal: AbortSignal) => Promise<Source | undefined>;
  signal: AbortSignal;
  owner: {
    current(): boolean;
    protectedDataAvailable(): Promise<boolean>;
  };
};

export async function prepareOverviewStepFact(
  input: ScopedStepRead & { readonly asOf: Date },
) {
  const { read, signal, owner } = input;
  const asOf = input.asOf.getTime();
  if (!Number.isFinite(asOf)) return;
  const current = (demand: AbortSignal) => {
    try {
      return !signal.aborted && !demand.aborted && owner.current() === true;
    } catch {
      return false;
    }
  };
  const protectedCurrent = async (demand: AbortSignal) =>
    current(demand) &&
    (await owner.protectedDataAvailable()) === true &&
    current(demand);
  const projectCurrent = async (demand: AbortSignal) => {
    try {
      if (!(await protectedCurrent(demand))) return;
      const source = await read(new Date(asOf), demand);
      if (
        !source ||
        source.period.window.toExclusive !== new Date(asOf).toISOString() ||
        !(await protectedCurrent(demand))
      )
        return;
      const projected = await project(source);
      return (await protectedCurrent(demand)) ? projected : undefined;
    } catch {
      // A failed read or unavailable protected owner must not turn into zero.
    }
  };
  const initial = await projectCurrent(signal);
  if (!initial || !current(signal)) return;
  let retired = false;
  const retained = decodeRetainedOverviewStepFact({
    kind: 'overview_steps',
    version: 1,
    asOf: new Date(asOf).toISOString(),
    revision: initial.revision,
  });
  if (!retained) return;
  const typedContent = 'overview_step_fact: ' + JSON.stringify(initial.fact);
  return Object.freeze({
    content: readableMaterialText(typedContent),
    typedContent,
    retained,
    // Private original rows, never included in provider content.
    observations: initial.observations,
    async revalidate(demand: AbortSignal) {
      if (retired) return false;
      const fresh = await projectCurrent(demand);
      if (fresh?.revision !== initial.revision || !current(demand))
        retired = true;
      return !retired;
    },
  });
}

/** Only after protected artifact ownership and purpose admission. The decoder
 * is not authority: report, role and full selected sensor are re-proved. */
export async function restoreOverviewStepFact(
  persisted: unknown,
  input: ScopedStepRead & { readonly now?: () => number },
) {
  const retained = decodeRetainedOverviewStepFact(persisted);
  if (!retained) return;
  const asOf = new Date(retained.asOf);
  if (asOf.getTime() > (input.now ?? Date.now)()) return;
  const fresh = await prepareOverviewStepFact({ ...input, asOf });
  if (fresh?.retained.revision !== retained.revision) return;
  return fresh;
}
