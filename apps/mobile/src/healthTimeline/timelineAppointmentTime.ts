import { localQueryTimestampKey, type SqlExecutor } from '@orot/storage';
import { appointmentStartTime } from '../calendar/appointmentTime';
import type {
  TimelineRecord,
  TimelineQuery,
  TimelineCursor,
} from './healthTimelineRecords';

/** A manual start edit restores the stored instant as the time authority. */
export const floatingAppointmentPredicate = `(
  coalesce(json_extract(source.payload_json, '$.startTimeAuthority'), '') <> 'manual'
  AND coalesce(json_type(source.payload_json, '$.calendarEventSnapshot.timeZoneIdentifier'), '') = 'null'
  AND coalesce(json_type(source.payload_json, '$.calendarEventSnapshot.floatingStartAt'), '') = 'text'
)`;

export function timelineRecordTime(row: TimelineRecord): string {
  if (row.kind === 'appointment') {
    const time = appointmentStartTime(row.record);
    // Keep original timestamp precision when the Calendar wall clock yields the same instant.
    if (time !== Date.parse(row.record.effectiveAt))
      return new Date(time).toISOString();
  }
  return row.record.effectiveAt;
}

export function timelineCursor(row: TimelineRecord): TimelineCursor {
  return {
    at: localQueryTimestampKey(timelineRecordTime(row)),
    kind: row.kind,
    id: row.record.id,
  };
}

// SQLite BINARY compares UTF-8 by code point. Use the same ordering for the bounded merge.
function binaryCompare(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const difference = a[index].codePointAt(0)! - b[index].codePointAt(0)!;
    if (difference) return difference;
  }
  return a.length - b.length;
}

function compareCursor(left: TimelineCursor, right: TimelineCursor): number {
  return (
    binaryCompare(left.at, right.at) ||
    binaryCompare(left.kind, right.kind) ||
    binaryCompare(left.id, right.id)
  );
}

/** Resolve floating starts with the same JS timezone rules as Schedule, including
 * ambiguous and nonexistent civil times. Keep at most a page of candidates. */
export async function mergeFloatingAppointments(
  sql: SqlExecutor,
  query: TimelineQuery,
  records: readonly TimelineRecord[],
  decode: (payload: unknown) => TimelineRecord,
  limit: number,
  cursor?: TimelineCursor,
) {
  if (!query.calendarAllowed || (query.kind && query.kind !== 'appointment'))
    return records;
  const from = localQueryTimestampKey(query.range.from);
  const to = localQueryTimestampKey(query.range.to);
  let best = records.map(record => ({ record, key: timelineCursor(record) }));
  let after: string | null = null;
  while (true) {
    const result = await sql.execute(
      `SELECT source.id, source.payload_json FROM appointments AS source
       WHERE ${floatingAppointmentPredicate}
         AND json_extract(source.payload_json, '$.status') = 'completed'
         AND json_type(source.payload_json, '$.calendarEventIdentifier') = 'text'
         AND (? IS NULL OR source.id > ?)
       ORDER BY source.id LIMIT ?`,
      [after, after, limit],
    );
    for (const item of result.rows) {
      const record = decode(item.payload_json);
      const key = timelineCursor(record);
      if (
        key.at >= from &&
        key.at < to &&
        (!cursor || compareCursor(key, cursor) < 0)
      )
        best.push({ record, key });
    }
    best = best
      .sort((left, right) => compareCursor(right.key, left.key))
      .slice(0, limit);
    if (result.rows.length < limit) return best.map(item => item.record);
    const lastId = result.rows.at(-1)?.id;
    if (typeof lastId !== 'string')
      throw new Error('Invalid floating appointment identity.');
    after = lastId;
  }
}
