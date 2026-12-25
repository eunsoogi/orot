import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { insert, nameOfSource, stored, type Marked } from './markedSources';
import { at } from './memoriesOverSources';
import type { MarkName } from './sourceMarkTable';
import { tables, write } from './syntheticRecordRows';

const tableOf: Readonly<Record<string, string>> = {
  ...tables,
  meal_record: 'meal_entries',
  conversation_photo: 'conversation_direct_photo_replies',
  conversation_user_statement: 'conversation_artifacts',
  generated_conversation: 'conversation_artifacts',
  generated_summary: 'symptom_summary_runs',
  generated_research: 'research_artifacts',
  reviewed_memory: 'agent_memory_records',
};
/** Every table that holds a source. */
export const sourceTables = [
  ...new Set([...Object.values(tableOf), 'transcript_segments']),
];
const remove = (db: SqlDatabase, { kind, row }: Marked) =>
  db.execute(
    `DELETE FROM ${kind === 'transcript_segment' ? 'source_records' : tableOf[stored(kind)]} WHERE id = ?`,
    [row],
  );
const edits: Readonly<Record<string, string>> = {
  meal_record: "effective_at = '2026-10-02T00:00:00.000Z'",
  conversation_user_statement:
    "result_json = json_set(result_json, '$.question', 'other words')",
  generated_conversation:
    "result_json = json_set(result_json, '$.answer', 'rewritten')",
  generated_summary: "result_json = json_set(result_json, '$.rewritten', 1)",
  generated_research:
    "snapshot_json = json_set(snapshot_json, '$.generatedText', 'rewritten')",
  reviewed_memory: "record_json = json_set(record_json, '$.text', 'rewritten')",
};

type LeftMark = Readonly<{ mark: MarkName; source: Marked }>;
/** Deletion marks as the app writes them: the kinds first. All in one statement
 * each, because SQLite prepares the triggers of the app for each statement. */
async function deletionMarks(db: SqlDatabase, left: readonly LeftMark[]) {
  const named = left.map(({ mark, source }) => {
    const [marker_table, of] = mark.split(', ');
    const { kind, row } = source;
    const isPhoto = kind === 'conversation_photo';
    return {
      ...{ marker_table, source_id: isPhoto ? row : nameOfSource(source) },
      kind: { 'its kind': stored(kind), 'no kind': null }[of!] ?? of,
      typed: Number(of !== 'no kind'),
    };
  });
  const from = (columns: string, where: string) =>
    `SELECT ${columns.replace(/\w+/gu, name => `json_extract(value, '$.${name}')`)} FROM json_each(?) WHERE ${where}`;
  const all = [JSON.stringify(named)];
  const keys = 'marker_table, source_id';
  await db.execute(
    `INSERT INTO typed_deletion_markers (${keys}, kind) ${from(`${keys}, kind`, "json_extract(value, '$.typed')")}`,
    all,
  );
  await db.execute(
    `INSERT INTO typed_deletion_write_context (${keys}) ${from(keys, '1')}`,
    all,
  );
  for (const table of new Set(named.map(one => one.marker_table)))
    await db.execute(
      `INSERT INTO ${table} (source_id) ${from('source_id', `json_extract(value, '$.marker_table') = '${table}'`)}`,
      all,
    );
  await db.execute('DELETE FROM typed_deletion_write_context');
}

/** Leave these marks, as `leaveMark` does. */
export async function leaveMarks(
  db: SqlDatabase,
  left: readonly LeftMark[],
  atOnce: boolean,
) {
  const isDeletion = ({ mark }: LeftMark) => mark.includes(', ');
  await deletionMarks(db, left.filter(isDeletion));
  for (const { mark, source } of left.filter(one => !isDeletion(one)))
    await leaveMark(db, mark, source, atOnce);
}

/** Leave this mark on the source. While the app runs, it deletes the rows that
 * the mark names in the same transaction (`atOnce`). */
async function leaveMark(
  db: SqlDatabase,
  mark: MarkName,
  source: Marked,
  atOnce: boolean,
) {
  const { kind, id, row } = source;
  const table = tableOf[stored(kind)]!;
  const set = (assignment: string, where = row, on = table) =>
    db.execute(`UPDATE ${on} SET ${assignment} WHERE id = ?`, [where]);
  const sessions = 'conversation_artifact_sessions';
  const memoryMark = (marker: string) =>
    insert(db, 'typed_deletion_markers', {
      ...{ marker_table: marker, source_id: id, kind },
    });
  switch (mark) {
    case 'nothing':
      return;
    case 'its row is gone':
      return remove(db, source);
    case 'its content was edited':
      return edits[kind]
        ? set(edits[kind])
        : write(db, stored(kind), row, 'other');
    case 'conversation_deleted_artifacts':
      await insert(db, mark, { id: row });
      return atOnce ? remove(db, source) : undefined;
    case 'conversation_artifact_removed_sessions':
      await insert(db, mark, { id: source.session });
      return atOnce
        ? db.execute(`DELETE FROM ${sessions} WHERE id = ?`, [source.session])
        : undefined;
    case 'hidden conversation':
      return set('hidden = 1, version = 1', source.session, sessions);
    case 'conversation_artifact_generation':
      return set('generation = 7', source.session, sessions);
    case 'legacy_symptom_deleted':
    case 'conversation_invalid_parents':
    case 'conversation_invalid_summaries':
      return insert(db, mark, { id: row });
    case 'research_artifact_invalid':
      return insert(db, mark, { id: Number(row) });
    case 'transcript_artifact_staleness':
      return insert(db, mark, {
        ...{ transcript_id: row, artifact_kind: kind, artifact_id: row },
        ...{ superseded_segment_id: 'r1', current_segment_id: 'r2' },
        invalidated_at: at,
      });
    case 'newer transcript revision':
      return createRecordRepository(db).transcripts.correct(id, 'other', at);
    case 'corrected note':
      return insert(db, table, {
        ...{ id: `next-${row}`, supersedes_id: row, entry_kind: 'note' },
        ...{ date_known: 0, recorded_at: at, ingested_at: at },
        payload_json: '{}',
      });
    case 'meal_entries.deleted_at':
      return set(`deleted_at = '${at}'`);
    case 'conversation_artifact_withdrawn_sources':
      return insert(db, mark, {
        ...{ artifact_id: row, record_kind: 'x', record_id: 'x' },
      });
    case 'conversation_request_removed_sources':
      await insert(db, 'conversation_request_sources', {
        ...{ request_id: row, source_id: `file-${row}` },
      });
      return insert(db, mark, { id: `file-${row}` });
    case 'saved_report_source_edits':
      return insert(db, mark, { report_kind: kind, report_id: id, closed: 1 });
    case 'saved_period_record_marks':
      return insert(db, mark, { report_kind: kind, report_id: id, closed: 1 });
    case 'memory deleted by the person':
      return memoryMark('saved_agent_memory');
    case 'memory withdrawn':
      return memoryMark('withdrawn_agent_memory');
    case 'saved_memory_changes':
      return insert(db, mark, { memory_id: id });
    default:
      throw new Error(`No writer for ${mark}`);
  }
}
