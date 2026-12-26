import { STORAGE_TABLES } from '@orot/storage';
import {
  jsonValueChangedPredicate,
  memoryContentChangedPredicate,
} from './memoryContentChange';
import { periodRecordKinds } from './periodRemovalIndexes';
import { savedMemoryClosures } from './savedMemoryClosures';
import { markedDeleted } from './savedMemoryDeletionMarks';
import { savedMemoryChanges, savedMemorySources } from './savedMemorySources';

const notRetired = (id: string) =>
  `NOT EXISTS (SELECT 1 FROM memory_parent_quarantine q WHERE q.memory_id = ${id})`;

/** Statement: these memories lose their use by AI, for good. `where` is a
 * condition on the links `s`. A memory that a newer save or an unverifiable
 * parent already took out of use stays as it is. */
export const markSavedMemories = (where: string) =>
  `INSERT INTO ${savedMemoryChanges} (memory_id)
      SELECT DISTINCT s.memory_id FROM ${savedMemorySources} s WHERE (${where})
        AND ${notRetired('s.memory_id')}
      ON CONFLICT (memory_id) DO NOTHING`;

/** Trigger, installed last: a memory that lost a source closes the memories over
 * it and, through its fence, the saved results that cite it, in the same write.
 * On an older database the triggers that watch the fences must be the current
 * ones by then: earlier versions of them removed such results. */
export const savedMemoryFence = `CREATE TRIGGER saved_memory_change_fenced AFTER INSERT ON ${savedMemoryChanges} BEGIN
    INSERT INTO ${savedMemoryChanges} (memory_id) SELECT id FROM (
      WITH RECURSIVE closed(id) AS (SELECT NEW.memory_id
        UNION SELECT s.memory_id FROM closed c JOIN ${savedMemorySources} s ON s.record_id = c.id AND s.record_kind = 'reviewed_memory'
      ) SELECT id FROM closed) over WHERE ${notRetired('over.id')}
      ON CONFLICT (memory_id) DO NOTHING;
    INSERT INTO agent_memory_removed_sources (source_id) SELECT c.memory_id FROM ${savedMemoryChanges} c
      WHERE NOT EXISTS (SELECT 1 FROM agent_memory_removed_sources known WHERE known.source_id = c.memory_id)
      ON CONFLICT (source_id) DO NOTHING; END`;

export type SourceChange = Readonly<{
  name: string;
  /** The table that the trigger watches. */
  table: string;
  event: 'INSERT' | 'UPDATE' | 'DELETE' | 'UPDATE OF hidden';
  when?: string;
  /** Condition on the links `s` of the memories to mark. */
  cited: string;
  /** Another table that the condition reads. */
  reads?: string;
}>;

const cites = (kind: string, id = 'OLD.id') =>
  `s.record_kind IN ('${kind}', '') AND s.record_id = ${id}`;
/** A citation of a record from Apple Health names the outside sample, not the
 * row. Two records of one document are not named by the ID of that document. */
const citesSample = (kind: string) =>
  `s.record_kind IN ('${kind}', '') AND json_extract(OLD.payload_json, '$.provenance.origin') = 'imported'
      AND s.record_id IN (SELECT value FROM json_each(OLD.payload_json, '$.provenance.sourceRecordIds')
        WHERE value NOT IN (SELECT id FROM source_records))`;

/** An import time, a description of the source and a review change no content. */
const content = (row: string) =>
  `json_remove(${row}.payload_json, '$.ingestedAt', '$.provenance', '$.reviewState')`;
const contentChanged = `OLD.id IS NOT NEW.id OR ${jsonValueChangedPredicate(content('OLD'), content('NEW'))}`;
const fieldsChanged = (column: string, ...fields: string[]) =>
  `OLD.id IS NOT NEW.id OR CASE WHEN json_valid(OLD.${column}) AND json_valid(NEW.${column}) THEN ${fields
    .map(
      field =>
        `json_extract(OLD.${column}, '$.${field}') IS NOT json_extract(NEW.${column}, '$.${field}')`,
    )
    .join(' OR ')} ELSE 1 END`;

/** What a review memory holds of an appointment is its date and time only. Of a
 * question it holds the text and that date. */
const heldFields: Readonly<Record<string, string>> = {
  appointment: fieldsChanged('payload_json', 'effectiveAt'),
  visit_question: fieldsChanged(
    'payload_json',
    'questionText',
    'effectiveAt',
    'appointmentId',
  ),
};

const records = Object.entries(STORAGE_TABLES).flatMap(
  ([kind, { table }]): SourceChange[] => {
    const cited = Object.hasOwn(periodRecordKinds, table)
      ? `(${cites(kind)}) OR (${citesSample(kind)})`
      : cites(kind);
    return [
      { name: `deleted_${kind}`, table, event: 'DELETE', cited },
      {
        name: `edited_${kind}`,
        table,
        event: 'UPDATE',
        when: heldFields[kind] ?? contentChanged,
        cited,
      },
    ];
  },
);

const keyOf = (json: string) =>
  `CASE WHEN json_valid(${json}) THEN json_extract(${json}, '$.meta.memoryKey') END`;
const note = { table: 'manual_history_entries', kind: 'manual_history' };
const meal = { table: 'meal_entries', cited: cites('meal_record') };
export const conversationPhotos = 'conversation_direct_photo_replies';
/** The ID of a cited photo is that of its message, '#' and its place there. */
const photoOf = (reply: string) =>
  `s.record_kind IN ('conversation_photo', '') AND substr(s.record_id, 1, length(${reply}) + 1) = ${reply} || '#'`;
const statement = 'conversation_user_statement';
const savedTurn = { table: 'conversation_artifacts', event: 'UPDATE' } as const;

/** Every write to a source that takes a saved memory out of use by AI. See also
 * savedMemoryClosures and, for AI results, memoriesOverClosedSources. */
export const savedMemorySourceChanges: readonly SourceChange[] = [
  ...records,
  { name: 'deleted_note', event: 'DELETE', ...note, cited: cites(note.kind) },
  {
    name: 'edited_note',
    event: 'UPDATE',
    ...note,
    when: contentChanged,
    cited: cites(note.kind),
  },
  // A correction adds a new note and keeps the old row.
  {
    name: 'corrected_note',
    event: 'INSERT',
    ...note,
    when: 'NEW.supersedes_id IS NOT NULL',
    cited: cites(note.kind, 'NEW.supersedes_id'),
  },
  { name: 'deleted_meal', event: 'DELETE', ...meal },
  // A deleted meal keeps its row for a while, so that it can be undone.
  {
    name: 'edited_meal',
    event: 'UPDATE',
    ...meal,
    when: `OLD.effective_at IS NOT NEW.effective_at OR NEW.deleted_at IS NOT NULL OR ${contentChanged}`,
  },
  {
    name: 'deleted_statement',
    table: 'conversation_artifacts',
    event: 'DELETE',
    cited: cites(statement),
  },
  // The memory holds the person's words and their time, not the answer.
  {
    name: 'edited_statement',
    ...savedTurn,
    when: fieldsChanged('result_json', 'question', 'createdAt', 'status'),
    cited: cites(statement),
  },
  // Also when only some of its questions were deleted and it stays in use.
  {
    name: 'edited_answer',
    ...savedTurn,
    when: 'OLD.result_json IS NOT NEW.result_json',
    cited: "s.record_kind = 'generated_conversation' AND s.record_id = OLD.id",
  },
  {
    name: 'hidden_statement',
    table: 'conversation_artifact_sessions',
    event: 'UPDATE OF hidden',
    when: 'NEW.hidden <> 0',
    reads: 'conversation_artifacts',
    cited: `s.record_kind IN ('${statement}', '')
        AND s.record_id IN (SELECT a.id FROM conversation_artifacts a WHERE a.session_id = NEW.id)`,
  },
  {
    name: 'deleted_photo',
    table: conversationPhotos,
    event: 'DELETE',
    cited: photoOf('OLD.id'),
  },
  {
    name: 'hidden_photo',
    table: 'conversation_artifact_sessions',
    event: 'UPDATE OF hidden',
    when: 'NEW.hidden <> 0',
    reads: conversationPhotos,
    cited: `EXISTS (SELECT 1 FROM ${conversationPhotos} r WHERE r.session_id = NEW.id AND ${photoOf('r.id')})`,
  },
  // A new save under the same key replaces the row. It is not a deletion of
  // what the saved memory rests on.
  {
    name: 'deleted_memory',
    table: 'agent_memory_records',
    event: 'DELETE',
    cited: `s.record_kind = 'reviewed_memory' AND s.record_id = OLD.id
        AND (${keyOf('(SELECT m.record_json FROM agent_memory_records m WHERE m.id = s.memory_id)')}) IS NOT (${keyOf('OLD.record_json')})`,
  },
  {
    name: 'edited_memory',
    table: 'agent_memory_records',
    event: 'UPDATE',
    when: `json_valid(OLD.record_json) AND json_valid(NEW.record_json) AND ${memoryContentChangedPredicate()}`,
    cited: "s.record_kind = 'reviewed_memory' AND s.record_id = OLD.id",
  },
  // The person deleted that memory. Its row can stay, without its text.
  {
    name: 'forgotten_memory',
    table: 'typed_deletion_markers',
    event: 'INSERT',
    when: "NEW.marker_table IN ('saved_agent_memory', 'withdrawn_agent_memory')",
    cited: "s.record_kind = 'reviewed_memory' AND s.record_id = NEW.source_id",
  },
  // The rule for records in a cited health period is that of setupPeriodRecordMarks.
  ...(['INSERT', 'UPDATE'] as const).map(event => ({
    name: `period_${event.toLowerCase()}`,
    table: 'saved_period_record_marks',
    event,
    // A deletion that is not finished sets only the second mark.
    when: "NEW.report_kind IN ('reviewed_memory', 'deleted:reviewed_memory') AND NEW.closed = 1",
    cited: 's.memory_id = NEW.report_id',
  })),
  // A row can stay when its own source is deleted, so no row reports it.
  ...['source_deletion_tombstones', 'agent_memory_removed_sources'].map(
    table => ({
      name: `marked_${table}`,
      table,
      event: 'INSERT' as const,
      cited: markedDeleted,
    }),
  ),
  // The deletion of a symptom first commits this fence, then removes the row.
  {
    name: 'fenced_symptom',
    table: 'legacy_symptom_deleted',
    event: 'INSERT',
    cited: cites('symptom_entry', 'NEW.id'),
  },
  ...(['INSERT', 'UPDATE'] as const).map(event => ({
    name: `stale_transcript_${event.toLowerCase()}`,
    table: 'transcript_artifact_staleness',
    event,
    cited:
      "s.record_kind IN (NEW.artifact_kind, '') AND s.record_id = NEW.artifact_id",
  })),
];

export const savedMemoryChangeTriggers = (present: ReadonlySet<unknown>) =>
  [...savedMemorySourceChanges, ...savedMemoryClosures(present)]
    .filter(
      ({ table, reads }) =>
        present.has(table) && (!reads || present.has(reads)),
    )
    .map(
      ({ name, table, event, when, cited }) =>
        `CREATE TRIGGER saved_memory_source_${name} AFTER ${event} ON ${table}${
          when ? ` WHEN ${when}` : ''
        } BEGIN ${markSavedMemories(cited)}; END`,
    );
