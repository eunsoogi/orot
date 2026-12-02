import { HealthObservationSchema } from '@orot/domain';
import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import { readOverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import {
  overviewMetricWindow,
  projectOverviewMetricSnapshot,
} from './metricLoader';
import { overviewAsleepIntervalCondition } from './overviewAsleepInterval';
import { readOverviewPreferenceProof } from './selectedOverviewSnapshot';

const sleepContributorLimit = 4096;

/** Sleep totals are interval unions. Keep every overlapping asleep row from
 * the two complete weeks, including intervals that start before the window. */
export async function readSelectedOverviewSleepComparison(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const { selection, witness } = await readOverviewPreferenceProof(tx);
  // The default card has no preference row. Its null witness is still part
  // of the exact receipt and changes when a preference row is written.
  if (!selection.includes('sleep') || signal.aborted) return;
  const period = await readOverviewChartHealthContext(
    tx,
    overviewMetricWindow(now),
  );
  const { metrics } = await projectOverviewMetricSnapshot(tx, now, [], period);
  const metric = metrics.sleep;
  const change = metric?.comparison;
  if (!metric || !change || signal.aborted) return;
  const days = period.days.filter(day => !day.partial).slice(-14);
  if (
    days.length !== 14 ||
    days[0]?.date !== change.previousDates[0] ||
    days.at(-1)?.date !== change.recentDates.at(-1)
  )
    return;

  const from = localQueryTimestampKeyExpression('r.effective_at');
  const to = localQueryTimestampKeyExpression(
    "json_extract(r.payload_json, '$.endedAt')",
  );
  const { rows } = await tx.execute(
    `SELECT r.id, r.payload_json FROM health_observations r
      WHERE ${overviewAsleepIntervalCondition}
        AND ${currentEvidenceCondition('health_observation')}
        AND ${from} < ? AND ${to} > ?
      ORDER BY r.id LIMIT ?`,
    [
      localQueryTimestampKey(days.at(-1)!.toExclusive),
      localQueryTimestampKey(days[0]!.fromInclusive),
      sleepContributorLimit + 1,
    ],
  );
  if (signal.aborted || !rows.length || rows.length > sleepContributorLimit)
    return;
  const observations = [];
  for (const row of rows) {
    if (typeof row.payload_json !== 'string') return;
    const parsed = HealthObservationSchema.safeParse(
      JSON.parse(row.payload_json),
    );
    if (!parsed.success) return;
    const record = parsed.data;
    // Retain the existing sleep lookup's HealthKit and measurement admission.
    // Any differently sourced contributor to the card makes this view unavailable.
    if (
      record.id !== row.id ||
      !record.endedAt ||
      record.observationKind !== 'measurement' ||
      record.value.kind !== 'text' ||
      record.provenance.source?.system !== 'healthkit' ||
      !record.provenance.source.sourceIdentifier
    )
      return;
    observations.push({ kind: 'health_observation' as const, record });
  }
  return {
    metric,
    period,
    observations,
    selectionWitness: witness,
    intervalEvidence: true as const,
  };
}
