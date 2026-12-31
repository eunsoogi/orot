import { readSelectedEvidenceRows } from '../readSelectedEvidenceRows';
import {
  scopedPhysicalColumns,
  type ScopedHealthMembers,
} from './scopedHealthMembers';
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
  scoped?: ScopedHealthMembers,
): Promise<HealthDoseHistory> {
  const { selection, parameters, sql, joins, range, rangeParameterCount } =
    doseHistorySelection(window, scoped !== undefined);
  const result = await executor.execute(sql, parameters);
  if (scoped) {
    const groups = [
      ['dose_history_events', 'dose_event', 'dose_events', 'scoped_dose_id'],
      [
        'dose_history_definitions',
        'medication_definition',
        'medication_definitions',
        'scoped_definition_id',
      ],
      [
        'dose_history_assertions',
        'medication_assertion',
        'medication_assertions',
        'scoped_assertion_id',
      ],
    ] as const;
    await readLinkedMembers(executor, scoped, result.rows, groups);
    if (selection.medicationName !== undefined) {
      // The name can qualify a row before pagination. Include every actual
      // linked candidate parent, even if its assertion expired or is off-page.
      try {
        const candidates = await readSelectedEvidenceRows(
          executor,
          `SELECT DISTINCT m.id AS scoped_definition_id,a.id AS scoped_assertion_id
            FROM dose_events d ${joins} WHERE ${range}
            ORDER BY scoped_definition_id,scoped_assertion_id`,
          parameters.slice(0, rangeParameterCount),
          scoped.signal,
        );
        await readLinkedMembers(executor, scoped, candidates.rows, [
          [
            'named_dose_definitions',
            'medication_definition',
            'medication_definitions',
            'scoped_definition_id',
          ],
          [
            'named_dose_assertions',
            'medication_assertion',
            'medication_assertions',
            'scoped_assertion_id',
          ],
        ]);
      } catch {
        // A named candidate scan that did not complete cannot prove membership.
      }
    }
  }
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

type LinkedMember = readonly [
  string,
  'dose_event' | 'medication_definition' | 'medication_assertion',
  string,
  string,
];
async function readLinkedMembers(
  executor: SqlExecutor,
  scoped: ScopedHealthMembers,
  rows: readonly Record<string, unknown>[],
  groups: readonly LinkedMember[],
) {
  for (const [key, kind, table, column] of groups) {
    const ids = new Set<string>();
    let complete = true;
    for (const row of rows) {
      const id = row[column];
      if (typeof id === 'string' && id) ids.add(id);
      else if (id !== null || kind === 'dose_event') complete = false;
    }
    if (complete)
      await scoped.read(
        executor,
        key,
        kind,
        `SELECT ${scopedPhysicalColumns} FROM ${table} r
       JOIN json_each(?) selected ON selected.value=r.id ORDER BY r.id`,
        [JSON.stringify([...ids])],
        ids,
      );
  }
}

/** Exact stock named and unnamed page plan; witness reuses its range/joins before filtering. */
export function doseHistorySelection(
  window: HealthContextWindow,
  scoped = false,
) {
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
  const rangeParameterCount = parameters.length;
  const limit = `LIMIT ${bind(selection.pageSize + 1)} OFFSET ${bind(selection.page * selection.pageSize)}`;
  const eventText = (key: string) =>
    `CASE WHEN json_type(d.payload_json, '$.${key}') = 'text' THEN json_extract(d.payload_json, '$.${key}') END AS ${key}`;
  const projection = `${name} AS name,
    ${eventText('effectiveAt')}, ${eventText('eventKind')},
    ${eventText('scheduledAt')}, ${eventText('observationStatus')}, ${eventText('scheduleType')},
    d.payload_json -> '$.dose' AS dose_json${scoped ? ', d.id AS scoped_dose_id, m.id AS scoped_definition_id, a.id AS scoped_assertion_id' : ''}`;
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
  return { selection, parameters, sql, joins, range, rangeParameterCount };
}
