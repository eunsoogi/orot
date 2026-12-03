import {
  floatingAppointmentPredicate,
  mergeFloatingAppointments,
  timelineCursor,
} from './timelineAppointmentTime';
import {
  STORAGE_TABLES,
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  parseRecord,
  type RecordMap,
  type SqlExecutor,
} from '@orot/storage';

export const timelineFilters = [
  'symptom_entry',
  'dose_event',
  'health_observation',
  'appointment',
] as const;
export type TimelineFilter = (typeof timelineFilters)[number];
type TimelineKind = TimelineFilter | 'encounter';

export type TimelineRecord = {
  [K in TimelineKind]: {
    readonly kind: K;
    readonly record: RecordMap[K];
    readonly medicationName: string | null;
  };
}[TimelineKind];

export type TimelineCursor = {
  readonly at: string;
  readonly kind: TimelineKind;
  readonly id: string;
};

export type TimelineRange = {
  readonly from: string;
  readonly to: string;
};

export type TimelineQuery = {
  readonly range: TimelineRange;
  readonly kind: TimelineFilter | null;
  readonly calendarAllowed: boolean;
};

export const timelinePageSize = 40;

function parseDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  // Parse at local midnight and reject the rollover that Date permits for invalid days.
  const date = new Date(value + 'T00:00:00');
  if (Number.isFinite(date.getTime()) && timelineDay(date) === value)
    return date;
}

export function timelineDay(date: Date): string {
  const components = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  return components
    .map((value, index) => String(value).padStart(index ? 2 : 4, '0'))
    .join('-');
}

/** Convert inclusive calendar dates to a half-open instant range, including DST transitions. */
export function timelineRange(
  start: string,
  end: string,
): TimelineRange | null {
  const first = parseDay(start);
  const last = parseDay(end);
  if (!first || !last || first > last) return null;
  last.setDate(last.getDate() + 1);
  return { from: first.toISOString(), to: last.toISOString() };
}

const timeKey = localQueryTimestampKeyExpression('source.effective_at');

function sourceCondition(kind: TimelineKind, calendarAllowed: boolean) {
  if (kind === 'symptom_entry')
    return 'AND NOT EXISTS (SELECT 1 FROM legacy_symptom_deleted WHERE id = source.id)';
  if (kind === 'appointment') {
    // A scheduled or cancelled appointment is not evidence that a visit happened.
    return `AND json_extract(source.payload_json, '$.status') = 'completed'
      ${calendarAllowed ? '' : "AND json_type(source.payload_json, '$.calendarEventIdentifier') IS NULL"}`;
  }
  return '';
}

function decode(
  kind: TimelineKind,
  payload: unknown,
  medicationPayload: unknown,
  assertionPayload: unknown,
): TimelineRecord {
  if (typeof payload !== 'string') throw new Error('Invalid timeline record.');
  const input: unknown = JSON.parse(payload);
  const medication =
    typeof medicationPayload === 'string'
      ? parseRecord('medication_definition', JSON.parse(medicationPayload))
      : null;
  const assertion =
    typeof assertionPayload === 'string'
      ? parseRecord('medication_assertion', JSON.parse(assertionPayload))
      : null;
  const medicationName =
    medication?.displayText ?? assertion?.medicationName ?? null;
  switch (kind) {
    case 'symptom_entry':
      return { kind, record: parseRecord(kind, input), medicationName };
    case 'dose_event':
      return { kind, record: parseRecord(kind, input), medicationName };
    case 'health_observation':
      return { kind, record: parseRecord(kind, input), medicationName };
    case 'appointment':
      return { kind, record: parseRecord(kind, input), medicationName };
    case 'encounter':
      return { kind, record: parseRecord(kind, input), medicationName };
  }
}

const medicationJoin = `LEFT JOIN medication_definitions AS medication
  ON selected.kind = 'dose_event'
  AND medication.id = json_extract(selected.payload_json, '$.medicationDefinitionId')
  LEFT JOIN medication_assertions AS assertion
  ON selected.kind = 'dose_event'
  AND assertion.id = json_extract(selected.payload_json, '$.medicationAssertionId')`;

/** Keyset pagination preserves distinct source IDs, including records with identical timestamps. */
export async function readTimelinePage(
  sql: SqlExecutor,
  query: TimelineQuery,
  cursor?: TimelineCursor,
) {
  // An actual encounter and a completed appointment retain their independent source IDs.
  const kinds: readonly TimelineKind[] =
    query.kind === 'appointment'
      ? ['appointment', 'encounter']
      : query.kind
        ? [query.kind]
        : [...timelineFilters, 'encounter'];
  const from = localQueryTimestampKey(query.range.from);
  const to = localQueryTimestampKey(query.range.to);
  const limit = timelinePageSize + 1;
  const lanes = kinds.map(
    kind => `SELECT * FROM (
    SELECT '${kind}' AS kind, source.id, ${timeKey} AS time, source.payload_json
    FROM ${STORAGE_TABLES[kind].table} AS source
    WHERE source.effective_at IS NOT NULL
      AND ${timeKey} >= ? AND ${timeKey} < ?
      ${sourceCondition(kind, query.calendarAllowed)}
      ${kind === 'appointment' && query.calendarAllowed ? `AND NOT ${floatingAppointmentPredicate}` : ''}
      ${cursor ? `AND (${timeKey}, '${kind}', source.id) < (?, ?, ?)` : ''}
    ORDER BY time DESC, source.id DESC LIMIT ?
  )`,
  );
  const result = await sql.execute(
    `SELECT selected.*, medication.payload_json AS medication_payload,
       assertion.payload_json AS assertion_payload
     FROM (${lanes.join(' UNION ALL ')}
       ORDER BY time DESC, kind DESC, id DESC LIMIT ?) AS selected
     ${medicationJoin}
     ORDER BY selected.time DESC, selected.kind DESC, selected.id DESC`,
    [
      ...kinds.flatMap(() =>
        cursor
          ? [from, to, cursor.at, cursor.kind, cursor.id, limit]
          : [from, to, limit],
      ),
      limit,
    ],
  );
  const candidates = await mergeFloatingAppointments(
    sql,
    query,
    result.rows.map(row =>
      decode(
        row.kind as TimelineKind,
        row.payload_json,
        row.medication_payload,
        row.assertion_payload,
      ),
    ),
    payload => decode('appointment', payload, null, null),
    limit,
    cursor,
  );
  const records = candidates.slice(0, timelinePageSize);
  const last = records.at(-1);
  const next =
    last && candidates.length > timelinePageSize
      ? timelineCursor(last)
      : undefined;
  return { records, next };
}

/** Point-read the same source for detail, under the same eligibility rules as the list. */
export async function readTimelineRecord(
  sql: SqlExecutor,
  identity: Pick<TimelineCursor, 'kind' | 'id'>,
  calendarAllowed: boolean,
): Promise<TimelineRecord | null> {
  const { kind, id } = identity;
  const result = await sql.execute(
    `SELECT selected.payload_json, medication.payload_json AS medication_payload,
       assertion.payload_json AS assertion_payload
    FROM (
      SELECT '${kind}' AS kind, source.payload_json FROM ${STORAGE_TABLES[kind].table} AS source
      WHERE source.id = ? AND source.effective_at IS NOT NULL ${sourceCondition(kind, calendarAllowed)}
    ) AS selected ${medicationJoin}`,
    [id],
  );
  const row = result.rows[0];
  return row
    ? decode(
        kind,
        row.payload_json,
        row.medication_payload,
        row.assertion_payload,
      )
    : null;
}
