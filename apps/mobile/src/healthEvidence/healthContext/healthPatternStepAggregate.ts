import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import {
  capturePatternMembership,
  patternMembershipSignal,
} from './scopedPatternMembership';
import { scopedRowPredicate } from './scopedMutationSql';
import { readScopedObservationMembers } from './readScopedObservationMembers';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import {
  healthContextCalendarParameter,
  healthContextCalendarSql,
} from './calendarSql';
import { quantitySensorSourceSql } from './quantitySensorSourceSql';
import type { HealthContextDay } from './types';

const concept = "lower(json_extract(r.payload_json, '$.concept'))";
const ended = "json_extract(r.payload_json, '$.endedAt')";
const start = localQueryTimestampKeyExpression('r.effective_at');
const end = localQueryTimestampKeyExpression(ended);
const ingestion = localQueryTimestampKeyExpression('r.ingested_at');
const amount = "json_extract(r.payload_json, '$.value.amount')";
const validSource =
  "nullif(trim(json_extract(r.payload_json, '$.provenance.source.sourceIdentifier')), '')";
const validDevice =
  "coalesce(nullif(trim(json_extract(r.payload_json, '$.provenance.source.productType')), ''), nullif(trim(json_extract(r.payload_json, '$.provenance.source.device.model')), ''))";
const maximumPackets = 50_000;

type StepDay = Readonly<{
  date: string;
  steps: number;
  sensor: string;
  packetCount: number;
  latestEndKey: string;
  contributors?: readonly string[];
}>;
type ContributorSelection = ReadonlySet<string>;

/** Aggregate only complete civil days of non-overlapping step intervals from
 * one identified source. Unlike the chart this cannot mix sources or impute a
 * partial packet. Recommendations receive only aggregate data, including the
 * greatest interval end key needed to order a same-night comparison. */
async function readStepDayCohorts(
  tx: SqlExecutor,
  days: readonly HealthContextDay[],
  dataAvailableThrough?: string,
  selectedDates?: ContributorSelection,
): Promise<readonly StepDay[]> {
  const complete = days.filter(day => !day.partial);
  if (!complete.length || (selectedDates && !selectedDates.size)) return [];
  const sourcePredicate = `${currentEvidenceCondition('health_observation')}
    AND ${concept} = 'step_count'
    AND json_extract(r.payload_json, '$.observationKind') = 'measurement'
    AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
    AND json_extract(r.payload_json, '$.value.unit') = 'count'
    ${dataAvailableThrough ? `AND ${ingestion} <= ?2` : ''}`;
  const calendar = healthContextCalendarParameter(complete);
  const parameters = [
    calendar,
    ...(dataAvailableThrough
      ? [localQueryTimestampKey(dataAvailableThrough)]
      : []),
  ];
  const packetScope = `${start} >= scope.lo AND ${start} < scope.hi`;
  const priorScope = `${start} < scope.lo AND ${end} > scope.lo`;
  const membershipQuery = (
    rowSource: string,
    includeCurrent: boolean,
  ) => `SELECT * FROM (WITH days(date, lower_key, upper_key) AS (${healthContextCalendarSql}),
    scope AS (SELECT min(lower_key) lo, max(upper_key) hi FROM days)
    SELECT r.id, r.effective_at, r.recorded_at, r.ingested_at, r.payload_json
    FROM scope CROSS JOIN ${rowSource} r
    WHERE ((${packetScope}) OR (${priorScope})) AND ${includeCurrent ? sourcePredicate : sourcePredicate.replace(currentEvidenceCondition('health_observation'), '1')})
    ORDER BY id`;
  const argumentsForSelection = dataAvailableThrough ? '?3' : '?2';
  const { rows } = await tx.execute(
    `SELECT * FROM (WITH days(date, lower_key, upper_key) AS (${healthContextCalendarSql}),
     scope AS (SELECT min(lower_key) lo, max(upper_key) hi FROM days),
     packets AS MATERIALIZED (
       SELECT ${start} AS first_key, ${end} AS last_key, ${amount} AS amount,
         ${selectedDates ? 'r.id AS packet_id,' : ''}
         CASE WHEN ${validSource} IS NOT NULL AND ${validDevice} IS NOT NULL
           THEN ${quantitySensorSourceSql} END AS sensor
       FROM scope CROSS JOIN health_observations r
       WHERE ${packetScope} AND ${sourcePredicate}
       LIMIT ${maximumPackets + 1}
     ), prior AS (
       SELECT max(${end}) AS last_key FROM scope CROSS JOIN health_observations r
       WHERE ${priorScope} AND ${sourcePredicate}
     ), sequenced AS (
       SELECT d.date, d.lower_key, p.sensor, p.amount,
         p.last_key, ${selectedDates ? 'p.packet_id,' : ''}
         CASE WHEN p.first_key < d.lower_key OR p.last_key > d.upper_key
           OR p.last_key <= p.first_key OR p.last_key IS NULL
           OR typeof(p.amount) NOT IN ('integer','real')
           OR p.amount < 0 OR p.amount > 9007199254740991
           OR p.amount != CAST(p.amount AS INTEGER) OR p.sensor IS NULL
           THEN 1 ELSE 0 END AS uncertain,
         p.first_key,
         max(p.last_key) OVER (
           PARTITION BY d.date ORDER BY p.first_key, p.last_key
           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
         ) AS previous_end
       FROM days d JOIN packets p ON p.first_key < d.upper_key
         AND (p.first_key >= d.lower_key OR p.last_key > d.lower_key)
     )
     SELECT date, min(sensor) AS sensor, total(amount) AS steps, count(*) AS packet_count,
       ${
         selectedDates
           ? `CASE WHEN date IN (SELECT value FROM json_each(${argumentsForSelection})) THEN
         json_group_array(packet_id ORDER BY first_key, sequenced.last_key, packet_id) END AS contributors,`
           : ''
       }
       max(sequenced.last_key) AS latest_end_key,
       count(DISTINCT sensor) AS sensor_count,
       max(uncertain OR coalesce(previous_end > first_key, 0)
         OR coalesce(prior.last_key > lower_key, 0)) AS uncertain
     FROM sequenced CROSS JOIN prior
     WHERE (SELECT count(*) FROM packets) <= ${maximumPackets}
     GROUP BY date ORDER BY date)`,
    [
      ...parameters,
      ...(selectedDates ? [JSON.stringify([...selectedDates])] : []),
    ],
  );
  if (patternMembershipSignal(tx))
    await capturePatternMembership(
      tx,
      'steps',
      [calendar, dataAvailableThrough ?? null],
      (key, signal) =>
        readScopedObservationMembers(
          tx,
          membershipQuery('health_observations', true),
          parameters,
          signal,
          key,
        ),
      scopedRowPredicate({
        table: 'health_observations',
        recordKind: 'health_observation',
        parameters,
        query: membershipQuery,
      }),
    );
  const sensors = new Set<string>();
  const usable: StepDay[] = [];
  for (const row of rows) {
    if (typeof row.sensor === 'string') sensors.add(row.sensor);
    // A mixed population isn't a single-source comparison, even if all mixed
    // days themselves would be withheld as invalid.
    if (row.sensor_count !== 1 || typeof row.sensor !== 'string') return [];
    if (
      row.uncertain === 0 &&
      typeof row.date === 'string' &&
      typeof row.steps === 'number' &&
      Number.isSafeInteger(row.steps) &&
      row.steps >= 0 &&
      typeof row.latest_end_key === 'string' &&
      typeof row.packet_count === 'number' &&
      Number.isSafeInteger(row.packet_count) &&
      row.packet_count > 0
    ) {
      if (selectedDates && !selectedDates.has(row.date)) continue;
      let contributors: readonly string[] | undefined;
      if (selectedDates) {
        if (typeof row.contributors !== 'string') return [];
        const parsed: unknown = JSON.parse(row.contributors);
        if (
          !Array.isArray(parsed) ||
          parsed.length !== row.packet_count ||
          parsed.some(id => typeof id !== 'string' || !id) ||
          new Set(parsed).size !== parsed.length
        )
          return [];
        contributors = parsed;
      }
      usable.push({
        date: row.date,
        steps: row.steps,
        sensor: row.sensor,
        packetCount: row.packet_count,
        latestEndKey: row.latest_end_key,
        ...(contributors ? { contributors } : {}),
      });
    }
  }
  return sensors.size === 1 ? usable : [];
}

/** Recommendation callers never request raw step identities. */
export async function readHealthPatternStepDays(
  tx: SqlExecutor,
  days: readonly HealthContextDay[],
  dataAvailableThrough?: string,
) {
  const rows = await readStepDayCohorts(tx, days, dataAvailableThrough);
  return new Map(rows.map(row => [row.date, row.steps]));
}

/** Selected comparison only: expose exact contributors for matched civil
 * dates, after the unchanged full-window single-sensor and overlap proof. */
export function readSelectedHealthPatternStepDays(
  tx: SqlExecutor,
  days: readonly HealthContextDay[],
  availableThrough: string | undefined,
  selectedDates: ContributorSelection,
) {
  return readStepDayCohorts(tx, days, availableThrough, selectedDates);
}

/** Bounded aggregate envelope only; count is for selected transport admission, not public evidence. */
export async function readHealthPatternStepMembership(
  tx: SqlExecutor,
  days: readonly HealthContextDay[],
  dataAvailableThrough?: string,
) {
  const rows = await readStepDayCohorts(tx, days, dataAvailableThrough);
  return new Map(
    rows.map(row => [
      row.date,
      {
        steps: row.steps,
        packetCount: row.packetCount,
        latestEndKey: row.latestEndKey,
      },
    ]),
  );
}
