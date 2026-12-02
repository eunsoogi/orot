import { HealthObservationSchema } from '@orot/domain';
import { localQueryTimestampKey, type SqlExecutor } from '@orot/storage';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import {
  overviewMetricWindow,
  projectOverviewMetricSnapshot,
} from './metricLoader';
import { overviewSleepStage } from './overviewSleepEpisode';
import { readOverviewPreferenceProof } from './selectedOverviewSnapshot';
import { readOverviewSleepEpisode } from './readOverviewSleepEpisode';

/** Read the one current native-shaped sleep episode in the guarded chart
 * transaction. A number from the fallback daily chart is not this episode. */
export async function readSelectedOverviewSleepEpisode(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const { selection, witness } = await readOverviewPreferenceProof(tx);
  // A null preference witness represents the same built-in selection that
  // Overview renders. Protected-read admission remains independent of it.
  if (!selection.includes('sleep') || signal.aborted) return;
  // With no episode requested this returns the same source-specific latest
  // timestamp but doesn't repeat the bounded episode query.
  const { metrics } = await projectOverviewMetricSnapshot(tx, now);
  const summary = metrics.sleep;
  if (!summary?.measuredAt || signal.aborted) return;
  let members: readonly string[] = [];
  let combinedSources = false;
  const episode = await readOverviewSleepEpisode(
    tx,
    summary.measuredAt,
    overviewMetricWindow(now),
    (ids, combined) => {
      members = ids;
      combinedSources = combined;
    },
    'overview-display',
  );
  const expectedMembers = new Set(members);
  if (
    !episode ||
    signal.aborted ||
    !members.length ||
    members.length > 512 ||
    expectedMembers.size !== members.length
  )
    return;
  const minutes = Math.round(episode.asleepMinutes);
  if (!Number.isSafeInteger(minutes) || minutes < 0) return;
  const { rows } = await tx.execute(
    `SELECT r.id, r.effective_at, r.payload_json FROM health_observations r
      JOIN json_each(?) member ON member.value = r.id WHERE
      ${currentEvidenceCondition('health_observation')}
      ORDER BY r.id`,
    [JSON.stringify(members)],
  );
  if (rows.length !== members.length || signal.aborted) return;
  const dependencies = [];
  for (const row of rows) {
    if (
      typeof row.id !== 'string' ||
      !expectedMembers.delete(row.id) ||
      typeof row.effective_at !== 'string' ||
      typeof row.payload_json !== 'string'
    )
      return;
    const parsed = HealthObservationSchema.safeParse(
      JSON.parse(row.payload_json),
    );
    if (!parsed.success) return;
    const record = parsed.data;
    if (
      record.id !== row.id ||
      localQueryTimestampKey(record.effectiveAt) !==
        localQueryTimestampKey(row.effective_at) ||
      record.observationKind !== 'measurement' ||
      record.value.kind !== 'text' ||
      !overviewSleepStage(record.value.text) ||
      record.provenance.source?.system !== 'healthkit'
    )
      return;
    dependencies.push({ kind: 'health_observation' as const, record });
  }
  return {
    selectionWitness: witness,
    // Whole observed durations only: no samples, stage timestamps, or source labels.
    fact: {
      metric: 'sleep' as const,
      statistic: combinedSources
        ? ('overview_latest_observed_episode' as const)
        : ('selected_sensor_latest_observed_episode' as const),
      displayedDate: summary.latest.date,
      asleepMinutes: minutes,
      stagesShown: episode.intervals.length > 0,
    },
    dependencies,
  };
}
