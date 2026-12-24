import type { SqlExecutor } from '@orot/storage';
import {
  builtOnReplacedDaily,
  CARRIED_SUMMARY_SOURCES_TABLE,
  replacedDailyVersion,
  usedSourceCites,
} from './carriedSummaryCitations';
import { citedRecordDeletions, citedRecordEdits } from './citedSourceChanges';
import { onReviewedMemoryDeletion } from './reviewedMemoryDeletion';
import { SAVED_REPORT_SOURCE_EDITS } from './savedReportSourceEdits';
import { replaceTriggerDefinition } from './triggerDefinition';

/** The one summary that the next Conversation session starts from, and what it
 * was written from. It is working data: no screen lists it and no log holds it. */
export const CARRIED_SUMMARY_TABLE = 'carried_summary';

const summary = CARRIED_SUMMARY_TABLE;
const sources = CARRIED_SUMMARY_SOURCES_TABLE;

/** Bytes of the one stored body: JSON, then spaces up to this size. A summary at
 * the largest target needs far less; a longer one loses claims before storing. */
export const CARRIED_SUMMARY_BODY_BYTES = 16 * 1024;

/**
 * Remove the summary and leave none of its text in the database file.
 *
 * A DELETE only unlinks a row, and SQLite keeps the old bytes in free pages. It
 * even skips writing a page that was overwritten and then freed in the same
 * transaction. So the body never frees a page: it always has the same size, and
 * SQLite writes a value of the same size over the old one. An empty body, all
 * spaces, means that there is no summary. This needs no setting for the whole
 * database and changes the cost of no other deletion.
 *
 * A pending source is a report that still waits for its summary. It holds no
 * text and stays, because the next summary is written from what is left.
 */
const emptyBody = `printf('%${CARRIED_SUMMARY_BODY_BYTES}s', '')`;
export const eraseCarriedSummaryStatements = [
  `UPDATE ${summary} SET body = ${emptyBody}`,
  `DELETE FROM ${sources} WHERE pending = 0`,
] as const;
const erase = `BEGIN ${eraseCarriedSummaryStatements.join('; ')}; END`;

const used = (kinds: readonly string[], condition: string) =>
  `EXISTS (SELECT 1 FROM ${sources} c WHERE c.pending = 0
    AND c.kind IN (${kinds.map(kind => `'${kind}'`).join(', ')}) AND ${condition})`;
/** A `question` is a turn whose answer was left out, so only its removal counts. */
const turn = ['turn', 'question'];
const conversation = [...turn, 'call'];
const visitTitle = (row: string) =>
  `CASE WHEN json_valid(${row}.payload_json) THEN json_extract(${row}.payload_json, '$.calendarEventSnapshot.title') END`;

/** Each trigger names the table whose change deletes a source or closes it to
 * models. All of them run in the transaction of that change. */
const triggers = (
  [
    [
      'turn_removed',
      'DELETE',
      'conversation_artifacts',
      used(turn, 'c.id = OLD.id'),
    ],
    [
      'turn_deleted',
      'INSERT',
      'conversation_deleted_artifacts',
      used(turn, 'c.id = NEW.id'),
    ],
    [
      'turn_rewritten',
      'INSERT',
      'conversation_invalid_parents',
      used(turn, 'c.id = NEW.id'),
    ],
    [
      'turn_withdrawn',
      'INSERT',
      'conversation_artifact_withdrawn_sources',
      used(['turn'], 'c.id = NEW.artifact_id'),
    ],
    [
      'turn_closed',
      'INSERT',
      SAVED_REPORT_SOURCE_EDITS,
      `NEW.report_kind = 'generated_conversation' AND ${used(['turn'], 'c.id = NEW.report_id')}
      AND NOT ${builtOnReplacedDaily('NEW.report_id')}`,
    ],
    [
      'turn_reopened',
      'UPDATE',
      'conversation_requests',
      `(NEW.status <> 'completed' OR NEW.input_json IS NOT NULL) AND ${used(turn, 'c.id = NEW.id')}`,
    ],
    [
      'call_removed',
      'DELETE',
      'conversation_voice_observed_captions',
      used(['call'], 'c.id = OLD.marker_id AND c.session_id = OLD.session_id'),
    ],
    [
      'session_hidden',
      'UPDATE',
      'conversation_artifact_sessions',
      `(NEW.hidden <> 0 OR OLD.id IS NOT NEW.id OR OLD.generation IS NOT NEW.generation) AND ${used(conversation, 'c.session_id = OLD.id')}`,
    ],
    [
      'session_removed',
      'DELETE',
      'conversation_artifact_sessions',
      used(conversation, 'c.session_id = OLD.id'),
    ],
    [
      'session_retired',
      'INSERT',
      'conversation_artifact_removed_sessions',
      used(conversation, 'c.session_id = NEW.id'),
    ],
    [
      'conversation_cleared',
      'UPDATE',
      'conversation_artifact_generation',
      `OLD.generation IS NOT NEW.generation AND ${used(conversation, '1')}`,
    ],
    [
      'daily_removed',
      'DELETE',
      'symptom_summary_runs',
      used(['daily'], 'c.id = OLD.id'),
    ],
    // The marker of a replaced version is skipped. The marker of the current
    // version also counts for an older one of its day that was read before.
    [
      'daily_closed',
      'INSERT',
      'conversation_invalid_summaries',
      `NOT ${replacedDailyVersion('NEW.id')} AND ${used(
        ['daily'],
        `(c.id = NEW.id OR c.id IN (SELECT version.run_id FROM daily_report_revisions version
        JOIN daily_report_revisions closed ON closed.identity_key = version.identity_key WHERE closed.run_id = NEW.id))`,
      )}`,
    ],
    [
      'recap_removed',
      'DELETE',
      'recap_results',
      used(['recap'], 'c.id = OLD.recording_id'),
    ],
    [
      'visit_removed',
      'DELETE',
      'appointments',
      used(['visit'], 'c.id = OLD.id'),
    ],
    [
      'visit_changed',
      'UPDATE',
      'appointments',
      `(OLD.id IS NOT NEW.id OR OLD.effective_at IS NOT NEW.effective_at OR ${visitTitle('OLD')} IS NOT ${visitTitle('NEW')})
      AND ${used(['visit'], 'c.id = OLD.id')}`,
    ],
  ] as const
).map(([name, event, table, when]) => ({
  table,
  sql: `CREATE TRIGGER carried_summary_${name} AFTER ${event} ON ${table} WHEN ${when} ${erase}`,
}));

/** A version that was made again is already closed, so a later change of a
 * record that only it cites closes nothing anew and no trigger above sees it.
 * The summary can still hold the value from before, so it watches the records
 * behind every version it was written from, replaced or not. */
const citationTriggers = [...citedRecordDeletions, ...citedRecordEdits].map(
  ({ name, event, when, cited }) =>
    `CREATE TRIGGER carried_${name} AFTER ${event} WHEN ${usedSourceCites(cited)}${when ? ` AND (${when})` : ''} ${erase}`,
);
const eraseWhen = (condition: string) =>
  `UPDATE ${summary} SET body = ${emptyBody} WHERE ${condition};
    DELETE FROM ${sources} WHERE pending = 0 AND EXISTS (SELECT 1 FROM ${summary} WHERE body = ${emptyBody});`;

const openSession = `EXISTS (SELECT 1 FROM conversation_artifact_sessions s
      JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
      WHERE s.id = c.session_id AND s.hidden = 0
      AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id = s.id))`;

/** SQL condition: every source used by the stored summary is still there and
 * open to models. The triggers keep this true; a reader checks it again. */
export const carriedSourcesOpen = (eligibleTurn: string) =>
  `NOT EXISTS (SELECT 1 FROM ${sources} c WHERE c.pending = 0 AND NOT CASE c.kind
    WHEN 'turn' THEN EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id = c.id AND a.session_id = c.session_id AND ${eligibleTurn}) AND ${openSession}
    WHEN 'question' THEN EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id = c.id AND a.session_id = c.session_id)
      AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = c.id)
      AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents d WHERE d.id = c.id) AND ${openSession}
    WHEN 'call' THEN EXISTS (SELECT 1 FROM conversation_voice_observed_captions v WHERE v.session_id = c.session_id AND v.marker_id = c.id) AND ${openSession}
    WHEN 'daily' THEN EXISTS (SELECT 1 FROM symptom_summary_runs r JOIN daily_report_revisions d ON d.run_id = r.id
      JOIN daily_report_heads h ON h.identity_key = d.identity_key AND h.deleted = 0
      WHERE r.id = c.id AND NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id = h.active_run_id))
    WHEN 'recap' THEN EXISTS (SELECT 1 FROM recap_results r WHERE r.recording_id = c.id)
    WHEN 'visit' THEN EXISTS (SELECT 1 FROM appointments v WHERE v.id = c.id)
    ELSE 0 END)`;

/** Additive. Run it after the tables it watches exist. Nothing executes when
 * the installed definitions are current, so a later start changes no schema. */
export async function setupCarriedSummary(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  );
  const present = new Set(rows.map(row => row.name));
  if (!present.has(summary))
    await tx.execute(`CREATE TABLE IF NOT EXISTS ${summary} (
      singleton INTEGER PRIMARY KEY NOT NULL CHECK (singleton = 1),
      body TEXT NOT NULL CHECK (length(CAST(body AS BLOB)) = ${CARRIED_SUMMARY_BODY_BYTES}))`);
  if (!present.has(sources))
    await tx.execute(`CREATE TABLE IF NOT EXISTS ${sources} (
      kind TEXT NOT NULL CHECK (kind IN ('turn', 'question', 'call', 'daily', 'recap', 'visit')),
      id TEXT NOT NULL,
      revision TEXT NOT NULL,
      session_id TEXT,
      pending INTEGER NOT NULL CHECK (pending IN (0, 1)),
      noted_at TEXT NOT NULL,
      PRIMARY KEY (kind, id, revision)) WITHOUT ROWID`);
  for (const { table, sql } of triggers)
    if (present.has(table)) await replaceTriggerDefinition(tx, sql);
  // The guards of saved summaries install every table watched here.
  if (!present.has('symptom_summary_runs')) return;
  for (const sql of citationTriggers) await replaceTriggerDefinition(tx, sql);
  await onReviewedMemoryDeletion(tx, 'carried_summary_memory_deleted', id =>
    eraseWhen(
      usedSourceCites(`record_kind = 'reviewed_memory' AND record_id = ${id}`),
    ),
  );
}
