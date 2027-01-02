import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';

export const periodRecordMarks = 'saved_period_record_marks';

/** Legacy readers date a row by its last import. Allow a same-value rewrite
 * before the provenance of a versioned period read was available. */
export const periodRecordImportedThrough = (row: string, cutoff: string) =>
  `(${cutoff} IS NULL OR ${localQueryTimestampKeyExpression(`${row}.ingested_at`)} <=
    max(${cutoff}, coalesce((SELECT saved_key FROM ${periodRecordMarks} WHERE report_kind = 'rewritten'), '')))`;

/** The saved results that cite a health period. `through` is the last import
 * time of a record that the result can have used, or NULL when that is not
 * known: a result of an earlier build has no saved time. */
export const periodResultOwners = {
  generated_conversation: {
    periods: 'conversation_artifact_periods',
    id: (row: string) => `${row}.artifact_id`,
    results: 'conversation_artifacts',
    result: 'OLD.id',
    through: 'coalesce(p.data_available_through_key, m.saved_key)',
  },
  generated_summary: {
    periods: 'symptom_summary_periods',
    id: (row: string) => `${row}.summary_id`,
    results: 'symptom_summary_runs',
    result: 'OLD.id',
    through: 'm.saved_key',
  },
  generated_research: {
    periods: 'research_artifact_periods',
    // Citations name a research row by this prefix and its integer ID.
    id: (row: string) => `'research-' || ${row}.artifact_id`,
    results: 'research_artifacts',
    result: "'research-' || OLD.id",
    through: 'm.saved_key',
  },
  // What one read gave to a voice call. Its mark also says that a record or
  // memory it names was edited or deleted (see closeCitingVoiceDeliveries).
  voice_delivery: {
    periods: 'conversation_voice_delivery_periods',
    id: (row: string) => `${row}.artifact_id`,
    results: 'conversation_voice_deliveries',
    result: 'OLD.id',
    through: 'coalesce(p.data_available_through_key, m.saved_key)',
  },
  // A saved memory cites a period through its visit questions. Here closed
  // means withdrawn for good (see savedMemorySourceChanges).
  reviewed_memory: {
    periods: 'saved_memory_periods',
    id: (row: string) => `${row}.memory_id`,
    results: 'agent_memory_records',
    result: 'OLD.id',
    through: 'coalesce(p.data_available_through_key, m.saved_key)',
  },
  // What a waiting answer read (see setupWaitingReads). Closed means that it
  // cannot continue.
  waiting_answer: {
    periods: 'conversation_waiting_periods',
    id: (row: string) => `${row}.artifact_id`,
    results: 'conversation_waiting_reads',
    result: 'OLD.request_id',
    through: 'coalesce(p.data_available_through_key, m.saved_key)',
  },
  // Only a deletion closes a visit question. An edited record leaves it as it is.
  visit_question: {
    periods: 'visit_question_periods',
    id: (row: string) => `${row}.question_id`,
    results: 'visit_questions',
    result: 'OLD.id',
    through: 'm.saved_key',
  },
} as const;
export type PeriodResultKind = keyof typeof periodResultOwners;
/** The mark of a deletion alone, next to the one that an edit sets as well. */
export type DeletionMark<K extends PeriodResultKind> = `deleted:${K}`;
export const onlyDeletions = (kind: PeriodResultKind) =>
  kind === 'visit_question' || kind === 'waiting_answer';

/** SQL condition: a record that this result used in a cited health period was
 * edited to another value or deleted. It closes the result to models only. */
export const usedPeriodRecordChanged = (
  kind: PeriodResultKind | DeletionMark<PeriodResultKind>,
  id: string,
) =>
  `EXISTS (SELECT 1 FROM ${periodRecordMarks} used
    WHERE used.report_kind = '${kind}' AND used.report_id = ${id} AND used.closed = 1)`;

/** The same condition for a deletion alone. */
export const usedPeriodRecordDeleted = (kind: PeriodResultKind, id: string) =>
  usedPeriodRecordChanged(onlyDeletions(kind) ? kind : `deleted:${kind}`, id);

/** SQL condition: the edit or the deletion of a record in a cited period closes
 * this result to models. The first step of a deletion sets only the mark of the
 * deletion, and the second one can still fail. */
export const usedPeriodRecordClosed = (kind: PeriodResultKind, id: string) =>
  `(${usedPeriodRecordChanged(kind, id)} OR ${usedPeriodRecordDeleted(kind, id)})`;

/** Whether the marks are installed. A read may come before the app's setup. */
export async function hasPeriodRecordMarks(sql: SqlExecutor) {
  const { rows } = await sql.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    [periodRecordMarks],
  );
  return rows.length > 0;
}
