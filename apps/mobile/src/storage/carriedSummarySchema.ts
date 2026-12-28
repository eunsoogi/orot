import type { SqlExecutor } from '@orot/storage';
import {
  CARRIED_SUMMARY_SOURCES_TABLE,
  usedSourceCites,
} from './carriedSummaryCitations';
import { carriedSummaryTriggers } from './carriedSummaryTriggers';
import { citedRecordDeletions, citedRecordEdits } from './citedSourceChanges';
import { onReviewedMemoryDeletion } from './reviewedMemoryDeletion';
import { replaceTriggerDefinition } from './triggerDefinition';
import { recordMarkedDeleted } from './typedDeletionMarkers';
import { voiceCallPartReadable } from './voiceCallLineage';

/** The one summary that the next Conversation session starts from, and what it
 * was written from. It is working data: no screen lists it and no log holds it. */
export const CARRIED_SUMMARY_TABLE = 'carried_summary';
/** The copies that the newest sessions started with, see `summarySlot`. */
export const SESSION_SUMMARY_COPIES = 4;
export const CARRIED_SESSION_SUMMARIES_TABLE = 'carried_session_summaries';

const summary = CARRIED_SUMMARY_TABLE;
const copies = CARRIED_SESSION_SUMMARIES_TABLE;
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
 *
 * A copy goes at the same time. The sources of an earlier summary stay in the
 * list while a later one is built on it, so they cover every copy too.
 */
export const emptyCarriedBody = `printf('%${CARRIED_SUMMARY_BODY_BYTES}s', '')`;
export const eraseCarriedSummaryStatements = [
  `UPDATE ${summary} SET body = ${emptyCarriedBody}`,
  `UPDATE ${copies} SET body = ${emptyCarriedBody}`,
  `DELETE FROM ${sources} WHERE pending = 0`,
] as const;
const erase = `BEGIN ${eraseCarriedSummaryStatements.join('; ')}; END`;

const eraseWhen = (condition: string) =>
  `UPDATE ${copies} SET body = ${emptyCarriedBody} WHERE ${condition};
    UPDATE ${summary} SET body = ${emptyCarriedBody} WHERE ${condition};
    DELETE FROM ${sources} WHERE pending = 0 AND EXISTS (SELECT 1 FROM ${summary} WHERE body = ${emptyCarriedBody});`;

const openSession = `EXISTS (SELECT 1 FROM conversation_artifact_sessions s
      JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
      WHERE s.id = c.session_id AND s.hidden = 0
      AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id = s.id))`;

/** SQL condition: every source used by the stored summary is still there, and a
 * turn meets `eligibleTurn`. The triggers keep this true; a reader checks it
 * again, and checks what the sources were built on (see readOpenBasis). A record
 * that is only marked as deleted has no trigger, so the reader finds it. */
export const carriedSourcesOpen = (eligibleTurn: string) =>
  `NOT EXISTS (SELECT 1 FROM ${sources} c WHERE c.pending = 0 AND NOT CASE c.kind
    WHEN 'basis' THEN 1
    WHEN 'turn' THEN EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id = c.id AND a.session_id = c.session_id AND ${eligibleTurn}) AND ${openSession}
    WHEN 'question' THEN EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id = c.id AND a.session_id = c.session_id)
      AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = c.id)
      AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents d WHERE d.id = c.id) AND ${openSession}
    WHEN 'call' THEN EXISTS (SELECT 1 FROM conversation_voice_observed_captions v WHERE v.session_id = c.session_id AND v.marker_id = c.id)
      AND ${voiceCallPartReadable('c.revision', 'c.id')} AND ${openSession}
    WHEN 'daily' THEN EXISTS (SELECT 1 FROM symptom_summary_runs r JOIN daily_report_revisions d ON d.run_id = r.id
      JOIN daily_report_heads h ON h.identity_key = d.identity_key AND h.deleted = 0
      WHERE r.id = c.id AND NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id = h.active_run_id))
    WHEN 'recap' THEN EXISTS (SELECT 1 FROM recap_results r WHERE r.recording_id = c.id) AND NOT (${recordMarkedDeleted('c.id', "'source_record'")})
    WHEN 'visit' THEN EXISTS (SELECT 1 FROM appointments v WHERE v.id = c.id) AND NOT (${recordMarkedDeleted('c.id', "'appointment'")})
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
  if (!present.has(copies))
    await tx.execute(`CREATE TABLE IF NOT EXISTS ${copies} (
      slot INTEGER PRIMARY KEY NOT NULL CHECK (slot BETWEEN 0 AND ${SESSION_SUMMARY_COPIES - 1}),
      body TEXT NOT NULL CHECK (length(CAST(body AS BLOB)) = ${CARRIED_SUMMARY_BODY_BYTES}))`);
  if (!present.has(sources))
    await tx.execute(`CREATE TABLE IF NOT EXISTS ${sources} (
      kind TEXT NOT NULL CHECK (kind IN ('turn', 'question', 'call', 'daily', 'recap', 'visit', 'basis')),
      id TEXT NOT NULL,
      revision TEXT NOT NULL,
      session_id TEXT,
      pending INTEGER NOT NULL CHECK (pending IN (0, 1)),
      noted_at TEXT NOT NULL,
      PRIMARY KEY (kind, id, revision)) WITHOUT ROWID`);
  for (const sql of carriedSummaryTriggers(present, erase))
    await replaceTriggerDefinition(tx, sql);
  // The guards of saved summaries install every table watched here.
  if (!present.has('symptom_summary_runs')) return;
  const cites = (cited: string) =>
    usedSourceCites(cited, present.has('research_artifact_sources'));
  // A result that a replaced Daily version closed already gets no new mark when
  // a record behind it changes later, and no trigger above sees the change. The
  // summary can still hold the value from before, so it watches those records.
  for (const change of [...citedRecordDeletions, ...citedRecordEdits]) {
    const { name, event, when, cited } = change;
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER carried_${name} AFTER ${event} WHEN ${cites(cited)}${when ? ` AND (${when})` : ''} ${erase}`,
    );
  }
  await onReviewedMemoryDeletion(tx, 'carried_summary_memory_deleted', id =>
    eraseWhen(cites(`record_kind = 'reviewed_memory' AND record_id = ${id}`)),
  );
}
