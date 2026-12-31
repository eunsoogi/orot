import { localQueryTimestampKeyExpression } from '@orot/storage';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import type { OverviewSleepEpisode } from '../../routes/overview/overviewSleepEpisode';

/** Overview has already unioned each label. Use those intervals only if
 * every observed asleep millisecond has exactly one scored stage. A scored
 * total must never come from prioritizing one conflicting classification. */
export function proveSelectedSleepStageDurations(
  episode: OverviewSleepEpisode,
): Readonly<{ deepSeconds: number; remSeconds: number }> | undefined {
  let previousEnd = -Infinity;
  let scoredMilliseconds = 0;
  let deepMilliseconds = 0;
  let remMilliseconds = 0;
  for (const interval of episode.intervals) {
    if (interval.stage === 'awake') continue;
    if (
      interval.stage === 'unspecified' ||
      interval.start < previousEnd ||
      !Number.isSafeInteger(interval.start) ||
      !Number.isSafeInteger(interval.end) ||
      interval.end <= interval.start
    )
      return;
    previousEnd = interval.end;
    const length = interval.end - interval.start;
    scoredMilliseconds += length;
    if (interval.stage === 'deep') deepMilliseconds += length;
    if (interval.stage === 'rem') remMilliseconds += length;
  }
  // Sparse gaps are not scored as any stage; no guessed zero will be added
  // to a comparison unless the feature defines a separate zero contract.
  if (
    scoredMilliseconds <= 0 ||
    scoredMilliseconds !== Math.round(episode.asleepMinutes * 60_000)
  )
    return;
  return {
    deepSeconds: deepMilliseconds / 1000,
    remSeconds: remMilliseconds / 1000,
  };
}

/** An affirmative same-source SQL certificate, not merely labels being present. */
export function sleepStageProjection(row: {
  stages_proven?: unknown;
  deep_ms?: unknown;
  rem_ms?: unknown;
}) {
  const deep = row.deep_ms;
  const rem = row.rem_ms;
  return row.stages_proven === 1 &&
    typeof deep === 'number' &&
    typeof rem === 'number' &&
    Number.isSafeInteger(deep) &&
    Number.isSafeInteger(rem) &&
    deep >= 0 &&
    rem >= 0
    ? { stageSeconds: { deepSeconds: deep / 1000, remSeconds: rem / 1000 } }
    : {};
}

/** The current HealthKit day query admits the same source, bounds and
 * generation for conflict flags only. In-bed is a container, not a conflicting
 * stage; an intersecting unknown or awake observation withholds stage facts. */
export const sleepConflictStage = (stage: string) =>
  `coalesce(${stage}, '') NOT IN ('0','inBed','3','4','5','asleepCore','asleepDeep','asleepREM')`;

export function sleepStageConflictProof(
  input: Readonly<
    Record<
      | 'start'
      | 'end'
      | 'finish'
      | 'sleepScope'
      | 'sleepSource'
      | 'stage'
      | 'cutoff',
      string
    >
  >,
) {
  const { start, end, finish, sleepScope, sleepSource, stage, cutoff } = input;
  return `CASE WHEN e.scored_count = e.member_count AND e.scored_ms = e.asleep_ms
    AND NOT EXISTS (
      SELECT 1 FROM health_observations r
      WHERE ${start} < ?1 AND (${start} >= ?2 OR ${end} > ?2)
        AND ${end} > ${start} AND ${sleepScope} AND ${sleepSource} = e.sensor
        AND ${sleepConflictStage(stage)}
        AND round((julianday(r.effective_at) - 2440587.5) * 86400000) < e.wake_ms
        AND round((julianday(${finish}) - 2440587.5) * 86400000) > e.onset_ms
        ${cutoff}
    ) THEN 1 ELSE 0 END AS stages_proven`;
}

const start = localQueryTimestampKeyExpression('r.effective_at');
const finish = "json_extract(r.payload_json, '$.endedAt')";
const end = localQueryTimestampKeyExpression(finish);
const ingestion = localQueryTimestampKeyExpression('r.ingested_at');
const stage = "json_extract(r.payload_json, '$.value.text')";
const sourceIdentifier =
  "json_extract(r.payload_json, '$.provenance.source.sourceIdentifier')";
const sleepSource = `json_array(${sourceIdentifier},
  json_extract(r.payload_json, '$.provenance.source.productType'),
  json_extract(r.payload_json, '$.provenance.source.device.model'),
  json_extract(r.payload_json, '$.provenance.source.device.manufacturer'),
  json_extract(r.payload_json, '$.provenance.origin'))`;
const sleepScope = `json_extract(r.payload_json, '$.concept') IN ('HKCategoryTypeIdentifierSleepAnalysis', 'sleep')
  AND json_extract(r.payload_json, '$.provenance.source.system') = 'healthkit'
  AND json_extract(r.payload_json, '$.observationKind') IN ('other','measurement')
  AND ${currentEvidenceCondition('health_observation')}`;
const stageLabel = `CASE
  WHEN ${stage} IN ('3','asleepCore') THEN 'core'
  WHEN ${stage} IN ('4','asleepDeep') THEN 'deep'
  WHEN ${stage} IN ('5','asleepREM') THEN 'rem' END`;

export const sleepQueryColumns = {
  start,
  finish,
  end,
  ingestion,
  stage,
  sourceIdentifier,
  sleepSource,
  sleepScope,
  stageLabel,
};
