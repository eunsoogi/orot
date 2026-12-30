import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
} from '@orot/storage';
import type { SqlExecutor, SqlValue } from '@orot/storage';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import type { HealthContextWindow, HealthDoseHistory } from './types';

/** Page observed event times in a half-open range and bound linked rows to the same snapshot cutoff. */
export async function readDoseHistory(
  executor: SqlExecutor,
  window: HealthContextWindow,
): Promise<HealthDoseHistory> {
  const selection = window.doseHistory;
  if (
    !selection ||
    !Number.isSafeInteger(selection.page) ||
    selection.page < 0 ||
    !Number.isSafeInteger(selection.page * selection.pageSize) ||
    !Number.isInteger(selection.pageSize) ||
    selection.pageSize < 1 ||
    selection.pageSize > 20 ||
    (selection.medicationName !== undefined && !selection.medicationName.trim())
  )
    throw new RangeError('Invalid dose history selection.');
  const parameters: SqlValue[] = [];
  const bind = (value: SqlValue) => `?${parameters.push(value)}`;
  const time = localQueryTimestampKeyExpression('d.effective_at');
  const cutoff = window.dataAvailableThrough;
  const ingestion = (alias: 'm' | 'a' | 'd') =>
    cutoff
      ? `AND ${localQueryTimestampKeyExpression(`${alias}.ingested_at`)} <= ${bind(localQueryTimestampKey(cutoff))}`
      : '';
  const name =
    "coalesce(json_extract(m.payload_json, '$.displayText'), json_extract(a.payload_json, '$.medicationName'))";
  const joins = `LEFT JOIN medication_definitions m ON m.id = json_extract(d.payload_json, '$.medicationDefinitionId')
      AND ${currentEvidenceCondition('medication_definition').replaceAll('r.id', 'm.id')} ${ingestion('m')}
    LEFT JOIN medication_assertions a ON a.id = json_extract(d.payload_json, '$.medicationAssertionId')
      AND ${currentEvidenceCondition('medication_assertion').replaceAll('r.id', 'a.id')} ${ingestion('a')}`;
  const range = `${time} >= ${bind(localQueryTimestampKey(window.fromInclusive))}
    AND ${time} < ${bind(localQueryTimestampKey(window.toExclusive))}
    AND ${currentEvidenceCondition('dose_event').replaceAll('r.id', 'd.id')} ${ingestion('d')}`;
  const limit = `LIMIT ${bind(selection.pageSize + 1)} OFFSET ${bind(selection.page * selection.pageSize)}`;
  const eventText = (key: string) =>
    `CASE WHEN json_type(d.payload_json, '$.${key}') = 'text' THEN json_extract(d.payload_json, '$.${key}') END AS ${key}`;
  const projection = `${name} AS name,
    ${eventText('effectiveAt')}, ${eventText('eventKind')},
    ${eventText('scheduledAt')}, ${eventText('observationStatus')}, ${eventText('scheduleType')},
    d.payload_json -> '$.dose' AS dose_json`;
  // For deeper unfiltered pages, skip earlier event keys before linking names.
  // Keep the first page a single indexed pass. Named pages must still qualify
  // their medication links before pagination.
  const filter =
    selection.medicationName === undefined
      ? ''
      : `AND ${name} = ${bind(selection.medicationName)} COLLATE NOCASE`;
  const sql =
    selection.medicationName === undefined && selection.page > 0
      ? `SELECT * FROM (
          WITH page AS MATERIALIZED (
            SELECT d.id, ${time} AS page_time FROM dose_events d
            WHERE ${range} ORDER BY ${time}, d.id ${limit}
          )
          SELECT ${projection} FROM page JOIN dose_events d USING (id)
          ${joins} ORDER BY page.page_time, d.id
        )`
      : `SELECT ${projection} FROM dose_events d ${joins} WHERE ${range}
          ${filter}
          ORDER BY ${time}, d.id ${limit}`;
  const result = await executor.execute(sql, parameters);
  const records = result.rows.slice(0, selection.pageSize).map(row => {
    if (
      typeof row.effectiveAt !== 'string' ||
      typeof row.eventKind !== 'string'
    )
      throw new Error('Invalid dose event.');
    const dose = (
      typeof row.dose_json === 'string' ? JSON.parse(row.dose_json) : undefined
    ) as { amount?: number; unit: string } | undefined;
    return {
      medicationName: typeof row.name === 'string' ? row.name : null,
      effectiveAt: row.effectiveAt,
      eventKind: row.eventKind,
      ...(typeof row.scheduledAt === 'string'
        ? { scheduledAt: row.scheduledAt }
        : {}),
      ...(typeof row.observationStatus === 'string'
        ? { observationStatus: row.observationStatus }
        : {}),
      ...(typeof row.scheduleType === 'string'
        ? { scheduleType: row.scheduleType }
        : {}),
      ...(dose ? { dose } : {}),
    };
  });
  return { records, hasMore: result.rows.length > selection.pageSize };
}
