import {
  isCanonicalWorkoutDisplayRowSql,
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import {
  workoutDurationConcept,
  workoutDurationSqlAmount,
  workoutDurationUnit,
} from '../../healthkit/workoutDurationAggregation';
import { defaultQuantityObservationEvidence } from '../defaultObservationEvidence';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import {
  healthContextCalendarParameter,
  healthContextCalendarSql,
} from './calendarSql';
import { quantitySensorSourceSql } from './quantitySensorSourceSql';
import type { HealthContextDay } from './types';

const start = localQueryTimestampKeyExpression('r.effective_at');
const ended = "json_extract(r.payload_json, '$.endedAt')";
const end = localQueryTimestampKeyExpression(ended);
const amount = "json_extract(r.payload_json, '$.value.amount')";
const source =
  "json_extract(r.payload_json, '$.provenance.source.sourceIdentifier')";
const device =
  "coalesce(nullif(trim(json_extract(r.payload_json, '$.provenance.source.productType')), ''), nullif(trim(json_extract(r.payload_json, '$.provenance.source.device.model')), ''))";
const elapsed = `round((julianday(${ended}) - julianday(r.effective_at)) * 86400000) / 60000.0`;
const cap = 10_000;
const maximumDaySessions = 128;
export const maximumSelectedWorkoutMembers = 2048;

export type PatternWorkoutDay = Readonly<{
  activeMinutes: number;
  elapsedMinutes: number;
  sessions: number;
  /** Exact last measured interval bound, only for local episode ordering. */
  latestEndKey: string;
  /** Local-only winning aggregate endpoints for exact civil clock cohorts. */
  clockBounds?: Readonly<{ firstStartAt: string; latestEndAt: string }>;
}>;

/** Aggregate only observed, disjoint complete sessions of one identified
 * HealthKit source. Use the deployed workout alias identity rule: equal
 * timestamps by themselves may never prove that two records are duplicates. */
type WorkoutDayWithLineage = PatternWorkoutDay &
  Readonly<{
    lineage?: Readonly<{ sourceKey: string; ids: readonly string[] }>;
  }>;

export function readHealthPatternWorkoutDays(
  tx: SqlExecutor,
  days: readonly HealthContextDay[],
  availableThrough?: string,
): Promise<ReadonlyMap<string, PatternWorkoutDay>> {
  return readPatternWorkoutProjection(tx, days, availableThrough);
}

export async function readPatternWorkoutProjection(
  tx: SqlExecutor,
  days: readonly HealthContextDay[],
  availableThrough?: string,
  selectedDates?: ReadonlySet<string>,
): Promise<ReadonlyMap<string, WorkoutDayWithLineage>> {
  const complete = days.filter(day => !day.partial);
  // The existing alias witness is current-data only; an earlier ingestion
  // cutoff could hide a canonical replacement. Do not reinterpret history.
  if (!complete.length || availableThrough) return new Map();
  const predicate = `lower(json_extract(r.payload_json, '$.concept')) = '${workoutDurationConcept}'
    AND json_extract(r.payload_json, '$.provenance.source.system') = 'healthkit'
    AND json_extract(r.payload_json, '$.provenance.origin') = 'imported'
    AND json_extract(r.payload_json, '$.observationKind') NOT IN ('diagnosis','allergy','procedure')
    AND ${currentEvidenceCondition('health_observation')}
    ${defaultQuantityObservationEvidence()}
    AND ${isCanonicalWorkoutDisplayRowSql('r.id', 'r.payload_json', 'r.effective_at')}`;
  const chosen = selectedDates
    ? JSON.stringify(
        complete
          .filter(day => selectedDates.has(day.date))
          .map(day => day.date),
      )
    : undefined;
  if (chosen === '[]') return new Map();
  const { rows } = await tx.execute(
    `SELECT * FROM (WITH days(date, lo, hi) AS (${healthContextCalendarSql}),
      bounds AS (SELECT min(lo) lo, max(hi) hi FROM days),
      sessions AS MATERIALIZED (
        SELECT ${start} AS started, ${end} AS finished, ${amount} AS active_minutes,
          r.effective_at AS started_at, ${ended} AS finished_at,
          ${elapsed} AS elapsed_minutes,
          CASE WHEN nullif(trim(${source}), '') IS NOT NULL AND ${device} IS NOT NULL
            THEN ${quantitySensorSourceSql} END AS sensor,
          CASE WHEN json_extract(r.payload_json, '$.value.kind') = 'quantity'
            AND json_extract(r.payload_json, '$.value.unit') = '${workoutDurationUnit}'
            AND typeof(${amount}) IN ('integer','real') AND ${workoutDurationSqlAmount(amount)}
            AND json_type(r.payload_json, '$.workout') = 'object'
            THEN 1 ELSE 0 END AS valid
          ${chosen ? ', r.id AS member_id' : ''}
        FROM bounds CROSS JOIN health_observations r
        WHERE ${start} < bounds.hi AND (${start} >= bounds.lo OR ${end} > bounds.lo)
          AND ${predicate}
        LIMIT ${cap + 1}
      ), linked AS (
        SELECT d.date, s.*,
          max(finished) OVER (PARTITION BY date ORDER BY started, finished
            ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prior_end,
          CASE WHEN started < d.lo OR finished >= d.hi OR finished <= started
            OR finished IS NULL OR elapsed_minutes IS NULL OR elapsed_minutes <= 0
            OR valid <> 1 OR active_minutes > elapsed_minutes OR sensor IS NULL
            THEN 1 ELSE 0 END AS uncertain
        FROM days d JOIN sessions s ON started < d.hi
          AND (started >= d.lo OR finished > d.lo)
      )
      SELECT date, min(sensor) AS sensor, count(*) AS session_count,
        max(finished) AS end_key,
        min(started || '|' || started_at) AS first_clock,
        max(finished || '|' || finished_at) AS last_clock,
        total(active_minutes) AS active_minutes, total(elapsed_minutes) AS elapsed_minutes,
        max(uncertain OR coalesce(prior_end > started, 0)) AS uncertain,
        count(DISTINCT sensor) AS sensors
        ${
          chosen
            ? `, CASE WHEN date IN (SELECT value FROM json_each(?2)) AND count(*) <= ${maximumDaySessions}
          THEN json_group_array(member_id) END AS member_ids`
            : ''
        }
      FROM linked
      WHERE (SELECT count(*) FROM sessions) <= ${cap}
      GROUP BY date)`,
    [healthContextCalendarParameter(complete), ...(chosen ? [chosen] : [])],
  );
  const sensors = new Set<string>();
  const byDay = new Map<string, WorkoutDayWithLineage>();
  for (const row of rows) {
    if (typeof row.sensor !== 'string' || row.sensors !== 1) return new Map();
    sensors.add(row.sensor);
    const {
      date,
      active_minutes: activeMinutes,
      elapsed_minutes: elapsedMinutes,
      session_count: sessions,
    } = row;
    if (
      row.uncertain !== 0 ||
      typeof date !== 'string' ||
      typeof row.end_key !== 'string' ||
      typeof activeMinutes !== 'number' ||
      !Number.isFinite(activeMinutes) ||
      typeof elapsedMinutes !== 'number' ||
      !Number.isFinite(elapsedMinutes) ||
      typeof sessions !== 'number' ||
      !Number.isSafeInteger(sessions) ||
      sessions <= 0 ||
      sessions > maximumDaySessions
    )
      continue;
    let lineage: WorkoutDayWithLineage['lineage'];
    if (selectedDates) {
      if (typeof row.member_ids !== 'string') continue;
      const ids: unknown = JSON.parse(row.member_ids);
      if (
        !Array.isArray(ids) ||
        ids.length !== sessions ||
        !ids.every(id => typeof id === 'string' && id.length > 0) ||
        new Set(ids).size !== ids.length
      )
        continue;
      lineage = { sourceKey: row.sensor, ids: ids.sort() };
    }
    const clockBounds = verifiedClockBounds(
      row.first_clock,
      row.last_clock,
      row.end_key,
    );
    byDay.set(date, {
      activeMinutes,
      elapsedMinutes,
      sessions,
      latestEndKey: row.end_key,
      ...(clockBounds ? { clockBounds } : {}),
      ...(lineage ? { lineage } : {}),
    });
  }
  return sensors.size === 1 ? byDay : new Map();
}

function verifiedClockBounds(
  first: unknown,
  last: unknown,
  expectedEndKey: string,
): PatternWorkoutDay['clockBounds'] {
  if (typeof first !== 'string' || typeof last !== 'string') return;
  const [startKey, firstStartAt] = first.split('|');
  const [endKey, latestEndAt] = last.split('|');
  try {
    if (
      !firstStartAt ||
      !latestEndAt ||
      endKey !== expectedEndKey ||
      startKey !== localQueryTimestampKey(firstStartAt) ||
      endKey !== localQueryTimestampKey(latestEndAt)
    )
      return;
    return { firstStartAt, latestEndAt };
  } catch {
    // Refuse clocks that cannot preserve an exact authoritatively ordered bound.
    return;
  }
}
