import { localQueryTimestampKey, type SqlExecutor } from '@orot/storage';
import {
  sleepQueryColumns,
  sleepStageConflictProof,
} from './healthPatternSleepStages';
import { sleepEpisodeBreakMilliseconds } from '../../routes/overview/overviewSleepEpisode';
import {
  maximumEpisodeMembers,
  projectSleepNights,
  type PatternSleepEpisode,
  type SelectedSleepEpisode,
  type SleepNightScope,
} from './healthPatternSleepNights';
import type { HealthContextDay, HealthContextWindow } from './types';

const {
  start,
  finish,
  end,
  ingestion,
  stage,
  sourceIdentifier,
  sleepSource,
  sleepScope,
  stageLabel,
} = sleepQueryColumns;
const maximumIntervals = 30_000;
export const maximumSelectedSleepMembers = 2048;
export type { PatternSleepEpisode };

/** Reuse the Overview episode separator and native HealthKit asleep namespace.
 * Build interval unions and episode envelopes in SQL. Nothing here fills gaps,
 * reads contributor IDs, or treats a midnight-truncated fragment as a night. */
export function readHealthPatternSleepEpisodes(
  tx: SqlExecutor,
  days: readonly HealthContextDay[],
  window: HealthContextWindow,
): Promise<readonly PatternSleepEpisode[]> {
  return readPatternSleepProjection(tx, days, window);
}

/** One aggregate read serves both night scopes. Only the meal comparison may
 * use `mealNights`, which also holds nights that began after midnight. */
export async function readHealthPatternSleepNights(
  tx: SqlExecutor,
  days: readonly HealthContextDay[],
  window: HealthContextWindow,
) {
  const rows = await readSleepRows(tx, days, window);
  const project = (nights: SleepNightScope): readonly PatternSleepEpisode[] =>
    projectSleepNights(rows, days, window, false, nights);
  return {
    sleepEpisodes: project('overnight'),
    mealNights: project('through-early-morning'),
  };
}

/** Selection is the only path to contributor IDs. It runs the same cohort
 * predicates and returns IDs only for already observed selected outcome days. */
export async function readPatternSleepProjection(
  tx: SqlExecutor,
  days: readonly HealthContextDay[],
  window: HealthContextWindow,
  selectedOutcomeDates?: ReadonlySet<string>,
  nights: SleepNightScope = 'overnight',
): Promise<readonly SelectedSleepEpisode[]> {
  const rows = await readSleepRows(tx, days, window, selectedOutcomeDates);
  return projectSleepNights(rows, days, window, !!selectedOutcomeDates, nights);
}

async function readSleepRows(
  tx: SqlExecutor,
  days: readonly HealthContextDay[],
  window: HealthContextWindow,
  selectedOutcomeDates?: ReadonlySet<string>,
) {
  if (days.filter(day => !day.partial).length < 2) return [];
  const fromMs = Date.parse(window.fromInclusive);
  const throughMs = Date.parse(window.toExclusive);
  const gap = sleepEpisodeBreakMilliseconds;
  // A shoulder on either side disqualifies any run that could enter from or
  // continue beyond the requested scope. Shoulder values never qualify.
  const paddedLower = localQueryTimestampKey(
    new Date(fromMs - gap).toISOString(),
  );
  const paddedUpper = localQueryTimestampKey(
    new Date(throughMs + gap).toISOString(),
  );
  const selected = selectedOutcomeDates
    ? days.filter(day => !day.partial && selectedOutcomeDates.has(day.date))
    : undefined;
  if (selected?.length === 0) return [];
  const selectedWindows =
    selected &&
    JSON.stringify(
      selected.map(day => [
        Date.parse(day.fromInclusive),
        Date.parse(day.toExclusive),
      ]),
    );
  const dateParameter = window.dataAvailableThrough ? '?4' : '?3';
  const { rows } = await tx.execute(
    `SELECT e.onset_ms, e.onset_key, e.wake_ms, e.asleep_ms, e.member_count, e.deep_ms, e.rem_ms
      ${selectedOutcomeDates ? ', e.member_sensor, e.member_ids' : ''},
      ${sleepStageConflictProof({
        start,
        end,
        finish,
        sleepScope,
        sleepSource,
        stage,
        cutoff: window.dataAvailableThrough ? `AND ${ingestion} <= ?3` : '',
      })}
    FROM (WITH intervals AS MATERIALIZED (
      SELECT CAST(round((julianday(r.effective_at) - 2440587.5) * 86400000) AS INTEGER) AS start_ms,
        ${start} AS start_key,
        CAST(round((julianday(${finish}) - 2440587.5) * 86400000) AS INTEGER) AS end_ms,
        CASE WHEN nullif(trim(${sourceIdentifier}), '') IS NOT NULL
          THEN ${sleepSource} END AS sensor, ${stageLabel} AS label
        ${selectedOutcomeDates ? ', r.id AS member_id' : ''}
      FROM health_observations r
      WHERE ${start} < ?1 AND (${start} >= ?2 OR ${end} > ?2)
        AND ${end} > ${start} AND ${sleepScope}
        AND json_extract(r.payload_json, '$.value.kind') = 'text'
        AND ${stage} IN ('1','3','4','5','asleepUnspecified','asleepCore','asleepDeep','asleepREM')
        ${window.dataAvailableThrough ? `AND ${ingestion} <= ?3` : ''}
      LIMIT ${maximumIntervals + 1}
    ), admitted AS (
      SELECT * FROM intervals WHERE (SELECT count(*) FROM intervals) <= ${maximumIntervals}
        AND (SELECT count(DISTINCT sensor) FROM intervals) = 1
        AND NOT EXISTS (SELECT 1 FROM intervals WHERE sensor IS NULL OR end_ms <= start_ms)
    ), ordered AS (
      SELECT *, max(end_ms) OVER (ORDER BY start_ms, end_ms
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS previous_end
      FROM admitted
    ), partitioned AS (
      SELECT *, sum(CASE WHEN previous_end IS NULL OR start_ms - previous_end > ${gap}
        THEN 1 ELSE 0 END) OVER (ORDER BY start_ms, end_ms) AS episode
      FROM ordered
    )
    SELECT * FROM (
    SELECT min(start_ms) AS onset_ms, min(start_key) AS onset_key, max(end_ms) AS wake_ms,
      min(sensor) AS sensor,
      sum(CASE WHEN label IS NOT NULL THEN stage_ms ELSE 0 END) AS scored_ms,
      sum(CASE WHEN label = 'deep' THEN stage_ms ELSE 0 END) AS deep_ms,
      sum(CASE WHEN label = 'rem' THEN stage_ms ELSE 0 END) AS rem_ms,
      count(label) AS scored_count,
      sum(max(0, end_ms - max(start_ms, coalesce(previous_end, start_ms)))) AS asleep_ms, count(*) AS member_count
      ${selectedOutcomeDates ? `, min(sensor) AS member_sensor, CASE WHEN count(*) <= ${maximumEpisodeMembers} THEN json_group_array(member_id) END AS member_ids` : ''}
    FROM (
      SELECT *, max(0, end_ms - max(start_ms, coalesce(max(end_ms) OVER (
        PARTITION BY episode, label ORDER BY start_ms, end_ms
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), start_ms))) AS stage_ms
      FROM partitioned
    ) GROUP BY episode
    ${
      selectedWindows
        ? `HAVING EXISTS (SELECT 1 FROM json_each(${dateParameter}) coverage
        WHERE wake_ms >= json_extract(coverage.value, '$[0]')
          AND wake_ms < json_extract(coverage.value, '$[1]'))`
        : ''
    })) e`,
    [
      paddedUpper,
      paddedLower,
      ...(window.dataAvailableThrough
        ? [localQueryTimestampKey(window.dataAvailableThrough)]
        : []),
      ...(selectedWindows ? [selectedWindows] : []),
    ],
  );
  return rows;
}
