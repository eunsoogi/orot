import { STORAGE_TABLES } from '@orot/storage';
import {
  jsonValueChangedPredicate,
  memoryContentChangedPredicate,
} from './memoryContentChange';
import { completeSummaries } from './summaryDeletionPolicy';

/** One change of a record that a saved result can cite. */
type CitedSourceChange = Readonly<{
  /** Name of the trigger that closes the summaries citing the record. */
  name: string;
  event: string;
  when?: string;
  /** Condition on the citation columns `record_kind` and `record_id`. */
  cited: string;
}>;

const records = Object.entries(STORAGE_TABLES);

const replacedTranscript = "json_extract(NEW.payload_json, '$.supersedesId')";
/** The person corrected a transcript sentence. The correction adds a revision
 * and keeps the row of the earlier one, which no result may rest on any more.
 * What was made from the sentence is marked in `transcript_artifact_staleness`
 * by the same correction. `alias` names the citation table. */
export const transcriptCorrection = (alias = '') => ({
  event: 'INSERT ON transcript_segments',
  when: `${replacedTranscript} IS NOT NULL`,
  cited: `${alias}record_kind = 'transcript_segment' AND ${alias}record_id = ${replacedTranscript}`,
});

/** Deletion of a cited record, by the person or by Apple Health sync. Deleting
 * a reviewed memory has a rule of its own (see onReviewedMemoryDeletion). */
export const citedRecordDeletions: readonly CitedSourceChange[] = [
  ...records.map(([kind, { table }]) => ({
    name: `summary_source_deleted_${kind}`,
    event: `DELETE ON ${table}`,
    cited: `record_kind = '${kind}' AND record_id = OLD.id`,
  })),
  // Manual history is outside STORAGE_TABLES but carries the same boundary.
  {
    name: 'summary_manual_history_deleted',
    event: 'DELETE ON manual_history_entries',
    cited: "record_kind = 'manual_history' AND record_id = OLD.id",
  },
  // A visit question or answer stays when its source is deleted, so no row
  // deletion reports it. Its fence closes the summaries that cite it.
  {
    name: 'summary_visit_record_kept',
    event: 'INSERT ON source_deletion_tombstones',
    cited:
      "record_kind IN ('visit_question', 'visit_question_record') AND record_id = NEW.source_id",
  },
  // The deletion of a symptom first commits this fence, then removes the row.
  {
    name: 'summary_parent_symptom_fenced',
    event: 'INSERT ON legacy_symptom_deleted',
    cited: "record_kind = 'symptom_entry' AND record_id = NEW.id",
  },
];

/** Edit of a cited record, by the person or by Apple Health sync. */
export const citedRecordEdits: readonly CitedSourceChange[] = [
  ...records.map(([kind, { table }]) => ({
    name: `summary_parent_source_changed_${kind}`,
    event: `UPDATE ON ${table}`,
    when: `OLD.id IS NOT NEW.id OR ${jsonValueChangedPredicate('OLD.payload_json', 'NEW.payload_json')}`,
    cited: `record_kind = '${kind}' AND record_id = OLD.id`,
  })),
  {
    name: 'summary_parent_memory_changed',
    event: 'UPDATE ON agent_memory_records',
    when: `OLD.id IS NOT NEW.id OR ${memoryContentChangedPredicate()}`,
    cited: "record_kind = 'reviewed_memory' AND record_id = OLD.id",
  },
  // A correction adds a successor and keeps the cited original row.
  {
    name: 'summary_parent_manual_corrected',
    event: 'INSERT ON manual_history_entries',
    when: 'NEW.supersedes_id IS NOT NULL',
    cited: "record_kind = 'manual_history' AND record_id = NEW.supersedes_id",
  },
  {
    name: 'summary_parent_manual_changed',
    event: 'UPDATE ON manual_history_entries',
    when: `OLD.id IS NOT NEW.id OR ${jsonValueChangedPredicate('OLD.payload_json', 'NEW.payload_json')}`,
    cited: "record_kind = 'manual_history' AND record_id = OLD.id",
  },
  { name: 'summary_parent_transcript_corrected', ...transcriptCorrection() },
  ...['INSERT', 'UPDATE'].map(event => ({
    name: `summary_parent_source_stale_${event.toLowerCase()}`,
    event: `${event} ON transcript_artifact_staleness`,
    cited: 'record_kind = NEW.artifact_kind AND record_id = NEW.artifact_id',
  })),
];

/** The summaries that cite a changed record. */
export const summariesCiting = (cited: string) =>
  `SELECT summary_id AS id FROM symptom_summary_sources WHERE ${cited}`;
export const completeSummariesCiting = (cited: string) =>
  completeSummaries(
    `SELECT summary_id FROM symptom_summary_sources WHERE ${cited}`,
  );
