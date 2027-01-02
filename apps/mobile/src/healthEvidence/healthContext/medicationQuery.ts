import type { ScopedHealthMembers } from './scopedHealthMembers';
import { scopedPhysicalColumns } from './scopedHealthMembers';
import {
  healthContextCalendarParameter,
  healthContextCalendarSql,
} from './calendarSql';
import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
} from '@orot/storage';
import type { SqlExecutor, SqlValue } from '@orot/storage';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import {
  readHealthContextCalendar,
  type HealthContextCalendarScope,
} from './calendarReadScope';
import type {
  HealthContextDay,
  HealthContextWindow,
  HealthMedicationProfile,
} from './types';

/** Current registrations use ingestion cutoff; dose history uses actual occurrence time. */
export async function readHealthMedicationContext(
  executor: SqlExecutor,
  window: HealthContextWindow,
  signal?: AbortSignal,
  calendar?: HealthContextCalendarScope,
  scoped?: ScopedHealthMembers,
): Promise<{
  medications: readonly HealthMedicationProfile[];
  truncated: boolean;
}> {
  if (signal?.aborted) throw new Error('Health context was cancelled.');
  const { selection, parameters } = medicationContextSelection(
    window,
    readHealthContextCalendar(calendar, window),
    scoped !== undefined,
  );
  const result = await executor.execute(
    `SELECT * FROM (
    ${selection}, dose_bounds AS (
      SELECT *, min(time_key) OVER medication_doses AS first_key,
        max(time_key) OVER medication_doses AS last_key
      FROM scoped_doses
      WINDOW medication_doses AS (PARTITION BY medication)
    ), dose_counts AS (
      SELECT medication,
        sum(CASE WHEN event IN ('taken', 'administered') OR status = 'taken' THEN 1 ELSE 0 END) AS taken,
        sum(CASE WHEN event = 'missed' OR status = 'skipped' THEN 1 ELSE 0 END) AS skipped,
        count(*) AS events, count(DISTINCT date) AS days,
        min(CASE WHEN time_key = first_key THEN occurred_at END) AS first_at,
        min(CASE WHEN time_key = last_key THEN occurred_at END) AS last_at
      FROM dose_bounds GROUP BY medication
    )
    SELECT c.*, coalesce(d.taken, 0) AS taken, coalesce(d.skipped, 0) AS skipped,
      coalesce(d.events, 0) AS events, coalesce(d.days, 0) AS days, d.first_at, d.last_at
    FROM catalog c LEFT JOIN dose_counts d ON d.medication = c.id
    WHERE c.archived IS NULL OR c.archived = 0 OR d.events > 0
    ORDER BY c.source, c.name, c.id
  )`,
    parameters,
  );
  if (signal?.aborted) throw new Error('Health context was cancelled.');
  if (scoped) {
    await scoped.read(
      executor,
      'medication_definitions',
      'medication_definition',
      `${selection} SELECT ${scopedPhysicalColumns} FROM medication_definitions r
       JOIN catalog c ON c.id = r.id AND c.source = 'healthkit_registration' ORDER BY r.id`,
      parameters,
    );
    await scoped.read(
      executor,
      'medication_assertions',
      'medication_assertion',
      `${selection} SELECT ${scopedPhysicalColumns} FROM medication_assertions r
       JOIN catalog c ON c.id = r.id AND c.source <> 'healthkit_registration' ORDER BY r.id`,
      parameters,
    );
    await scoped.read(
      executor,
      'dose_events',
      'dose_event',
      `${selection} SELECT ${scopedPhysicalColumns} FROM dose_events r
       JOIN (SELECT DISTINCT dose_id FROM scoped_doses) d ON d.dose_id = r.id ORDER BY r.id`,
      parameters,
    );
  }
  const medications = result.rows.map(row => {
    if (
      typeof row.id !== 'string' ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      ![
        'healthkit_registration',
        'current_user_confirmation',
        'prescription_record',
      ].includes(String(row.source)) ||
      !['taken', 'skipped', 'events', 'days'].every(
        key =>
          typeof row[key] === 'number' &&
          Number.isSafeInteger(row[key]) &&
          Number(row[key]) >= 0,
      )
    )
      throw new Error('Health context returned invalid medication statistics.');
    return {
      identity: row.id,
      name: row.name,
      source: row.source as HealthMedicationProfile['source'],
      ...(typeof row.schedule === 'number'
        ? { scheduleRegistered: row.schedule === 1 }
        : {}),
      ...(typeof row.archived === 'number'
        ? { archived: row.archived === 1 }
        : {}),
      ...(typeof row.instruction === 'string'
        ? { dosageInstruction: row.instruction }
        : {}),
      ...(typeof row.confirmed === 'string'
        ? { assertedAt: row.confirmed }
        : {}),
      taken: row.taken as number,
      skipped: row.skipped as number,
      otherDoseRecords:
        Number(row.events) - Number(row.taken) - Number(row.skipped),
      // Days with recorded events are not a prescribed-dose or adherence denominator.
      daysWithDoseRecords: row.days as number,
      ...(typeof row.first_at === 'string'
        ? { firstDoseAt: row.first_at }
        : {}),
      ...(typeof row.last_at === 'string' ? { lastDoseAt: row.last_at } : {}),
    };
  });
  return { medications, truncated: false };
}

/** Exact catalog and admitted dose cohort shared by live row witnesses. */
export function medicationContextSelection(
  window: HealthContextWindow,
  days: readonly HealthContextDay[],
  scoped = false,
) {
  const at = localQueryTimestampKeyExpression('d.effective_at');
  const hasCutoff = window.dataAvailableThrough !== undefined;
  const definitionIngestionFilter = hasCutoff
    ? `AND ${localQueryTimestampKeyExpression('r.ingested_at')} <= ?`
    : '';
  const assertionIngestionFilter = hasCutoff
    ? `AND ${localQueryTimestampKeyExpression('r.ingested_at')} <= ?`
    : '';
  const doseIngestionFilter = hasCutoff
    ? `AND ${localQueryTimestampKeyExpression('d.ingested_at')} <= ?`
    : '';
  const parameters: SqlValue[] = [healthContextCalendarParameter(days)];
  if (window.dataAvailableThrough)
    parameters.push(localQueryTimestampKey(window.dataAvailableThrough));
  parameters.push(localQueryTimestampKey(window.toExclusive));
  if (window.dataAvailableThrough)
    parameters.push(localQueryTimestampKey(window.dataAvailableThrough));
  parameters.push(localQueryTimestampKey(window.fromInclusive));
  if (window.dataAvailableThrough)
    parameters.push(localQueryTimestampKey(window.dataAvailableThrough));
  // Each local-day interval is already clipped to the exact report window.
  // Lead with the calendar so the dose-time index seeks each interval once.
  // Repeating the whole-window bounds can make SQLite use those for every day.
  // Compute both exact endpoints in one shared medication partition instead
  // of sorting all accepted doses in opposite directions. At an equal
  // normalized instant, MIN preserves the original raw timestamp tie-break.
  const selection = `WITH days(date, from_key, to_key) AS (${healthContextCalendarSql}), catalog AS (
      SELECT id, json_extract(payload_json, '$.displayText') AS name,
        'healthkit_registration' AS source, json_extract(payload_json, '$.hasSchedule') AS schedule,
        json_extract(payload_json, '$.isArchived') AS archived, NULL AS instruction, NULL AS confirmed
      FROM medication_definitions r WHERE ${currentEvidenceCondition('medication_definition')}
        ${definitionIngestionFilter}
      UNION ALL
      SELECT id, json_extract(payload_json, '$.medicationName') AS name,
        CASE json_extract(payload_json, '$.assertionKind')
          WHEN 'current_medication_confirmation' THEN 'current_user_confirmation' ELSE 'prescription_record' END,
        NULL, NULL, json_extract(payload_json, '$.dosageInstruction'), effective_at
      FROM medication_assertions r
      WHERE effective_at IS NOT NULL AND ${localQueryTimestampKeyExpression('effective_at')} < ?
        ${assertionIngestionFilter}
        AND ${currentEvidenceCondition('medication_assertion')}
        AND (json_extract(payload_json, '$.endsAt') IS NULL
          OR ${localQueryTimestampKeyExpression("json_extract(payload_json, '$.endsAt')")} >= ?)
    ), scoped_doses AS (
      SELECT ${scoped ? 'd.id AS dose_id,' : ''} coalesce(json_extract(d.payload_json, '$.medicationDefinitionId'),
                      json_extract(d.payload_json, '$.medicationAssertionId')) AS medication,
        json_extract(d.payload_json, '$.eventKind') AS event,
        json_extract(d.payload_json, '$.observationStatus') AS status,
        d.effective_at AS occurred_at, ${at} AS time_key, day.date AS date
      FROM days day CROSS JOIN dose_events d ON ${at} >= day.from_key AND ${at} < day.to_key
      WHERE ${currentEvidenceCondition('dose_event').replaceAll('r.id', 'd.id')}
        ${doseIngestionFilter}
    )`;
  return { selection, parameters };
}
