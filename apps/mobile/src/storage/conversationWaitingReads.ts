import type { SqlExecutor } from '@orot/storage';
import type { AnswerReads } from '../aiFeatures/integration/answerReads';
import {
  appendConversationPeriod,
  waitingPeriodVersions,
} from './conversationPeriodCutoff';
import {
  recordTables,
  resultTables,
  storedId,
  tablesIn,
} from './deletableRecords';
import { setupPeriodRecordMarks } from './periodRecordMarks';
import {
  hasPeriodRecordMarks,
  periodRecordMarks,
  usedPeriodRecordChanged,
} from './periodRecordOwners';
import { readRecordsDeleted } from './readRecordsDeleted';
import { checkedUntilNow, setupRecentDeletions } from './recentDeletions';
import {
  emptiedAtStart,
  eraseRecovery,
  recoveryTables,
} from './retiredMemoryRecovery';
import { replaceTriggerDefinitions } from './triggerDefinition';
import { recordMarkedDeleted } from './typedDeletionMarkers';

const reads = 'conversation_waiting_reads';
const sources = 'conversation_waiting_sources';
const periods = 'conversation_waiting_periods';
const waiting = 'waiting_answer';

const isClosed = (id: string) => usedPeriodRecordChanged(waiting, id);
const close = (select: string) =>
  `INSERT INTO ${periodRecordMarks} (report_kind, report_id, closed)
      SELECT DISTINCT '${waiting}', read.id, 1 FROM (${select}) read WHERE NOT ${isClosed('read.id')}
      ON CONFLICT (report_kind, report_id) DO UPDATE SET closed = 1;`;

const closeReaders = (where: string) =>
  close(`SELECT s.artifact_id AS id FROM ${sources} s WHERE ${where}`);

const openAnswers = "r.status IN ('active', 'interrupted')";
const pausedReport =
  "SELECT request_id AS id FROM daily_report_warm_checkpoints WHERE phase IN ('armed', 'paused')";

/** An answer whose reads are not known: an earlier build paused it, or the app
 * ended while it ran. It may have read the deleted record, so it ends. */
const closeUnknown = close(`SELECT r.id FROM conversation_requests r
        WHERE ${openAnswers} AND r.status = 'interrupted'
        AND EXISTS (SELECT 1 FROM conversation_workflow_resumes own WHERE own.request_id = r.id)
        AND NOT EXISTS (SELECT 1 FROM ${reads} known WHERE known.request_id = r.id)
        AND r.id NOT IN (${pausedReport})`);

/** A running answer goes on with what it holds. What it stored meanwhile goes
 * when it ends, or at the next start when the app ends first. */
const emptyRunningLater = `INSERT INTO typed_deletion_markers (marker_table, source_id, kind)
      SELECT '${emptiedAtStart}', open.id, 'conversation_request' FROM (
        SELECT r.id FROM conversation_requests r WHERE ${openAnswers} AND r.status = 'active' UNION ${pausedReport}) open
      WHERE NOT EXISTS (SELECT 1 FROM typed_deletion_markers m
        WHERE m.marker_table = '${emptiedAtStart}' AND m.source_id = open.id AND m.kind = 'conversation_request');`;

const recordDeleted = `${closeUnknown}
      ${emptyRunningLater}`;

const forget = (id: string) => `DELETE FROM ${reads} WHERE request_id = ${id};
      DELETE FROM ${periodRecordMarks} WHERE report_kind = '${waiting}' AND report_id = ${id};`;
const forgetLater = (id: string) =>
  `DELETE FROM typed_deletion_markers WHERE marker_table = '${emptiedAtStart}' AND source_id = ${id};`;

const erase = (id: string) => `${eraseRecovery(`= ${id}`).join(';\n      ')};`;

/** Which records each waiting answer read. When the person deletes one of them,
 * the answers that read it cannot continue and their stored work goes in the
 * same transaction. An added or edited record, and a deleted one that an answer
 * did not read, leave the answer as it is. */
export async function setupWaitingReads(tx: SqlExecutor) {
  const present = await tablesIn(tx);
  if (!recoveryTables.every(name => present.has(name))) return;
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${reads} (request_id TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID`,
  );
  // The columns are named like those of the saved answers, so the same trigger
  // conditions apply.
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${sources} (artifact_id TEXT NOT NULL, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, PRIMARY KEY (artifact_id, record_kind, record_id)) WITHOUT ROWID`,
  );
  await tx.execute(
    `CREATE INDEX IF NOT EXISTS ${sources}_record ON ${sources} (record_id, record_kind)`,
  );
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${periods} (artifact_id TEXT NOT NULL, topic TEXT NOT NULL, from_key TEXT NOT NULL, to_key TEXT NOT NULL, data_available_through_key TEXT, PRIMARY KEY (artifact_id, topic, from_key, to_key)) WITHOUT ROWID`,
  );
  await tx.execute(
    `CREATE INDEX IF NOT EXISTS ${periods}_scope ON ${periods} (topic, from_key, to_key)`,
  );
  await tx.execute(
    "CREATE INDEX IF NOT EXISTS conversation_requests_open ON conversation_requests (status) WHERE status IN ('active', 'interrupted')",
  );
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${waitingPeriodVersions} (
      artifact_id TEXT NOT NULL, topic TEXT NOT NULL, from_key TEXT NOT NULL, to_key TEXT NOT NULL,
      data_available_through_key TEXT NOT NULL, read_mutation INTEGER NOT NULL,
      PRIMARY KEY (artifact_id, topic, from_key, to_key, data_available_through_key, read_mutation)) WITHOUT ROWID`,
  );
  await setupRecentDeletions(tx, present);
  await setupPeriodRecordMarks(tx, waiting);
  const deleted = (table: string, kinds: readonly string[], more: string) =>
    `CREATE TRIGGER waiting_answer_deleted_${table} AFTER DELETE ON ${table} BEGIN
      ${closeReaders(`s.record_id = ${storedId(table, 'OLD')} AND s.record_kind IN (${kinds.map(kind => `'${kind}'`).join(', ')})`)}
      ${more} END`;
  const finished = "NEW.status NOT IN ('active', 'interrupted')";
  await replaceTriggerDefinitions(tx, [
    `CREATE TRIGGER waiting_answer_reads_removed AFTER DELETE ON ${reads} BEGIN
      DELETE FROM ${sources} WHERE artifact_id = OLD.request_id;
      DELETE FROM ${periods} WHERE artifact_id = OLD.request_id;
      DELETE FROM ${waitingPeriodVersions} WHERE artifact_id = OLD.request_id; END`,
    ...['INSERT', 'UPDATE OF closed'].map(
      event => `CREATE TRIGGER waiting_answer_closed_${event.slice(0, 6).toLowerCase()} AFTER ${event} ON ${periodRecordMarks}
      WHEN NEW.report_kind = '${waiting}' AND NEW.closed = 1
        AND EXISTS (SELECT 1 FROM conversation_requests r WHERE r.id = NEW.report_id AND r.status = 'interrupted') BEGIN
      ${erase('NEW.report_id')} END`,
    ),
    `CREATE TRIGGER waiting_answer_stopped AFTER UPDATE OF status ON conversation_requests
      WHEN NEW.status = 'interrupted' AND ${isClosed('NEW.id')} BEGIN
      ${erase('NEW.id')} END`,
    `CREATE TRIGGER waiting_answer_continued AFTER UPDATE OF status ON conversation_requests
      WHEN NEW.status IS NOT 'interrupted' AND OLD.status IS NOT NEW.status BEGIN
      ${checkedUntilNow(present, 'NEW.id', `NEW.status = 'active' AND NOT ${isClosed('NEW.id')} AND EXISTS (SELECT 1 FROM ${reads} known WHERE known.request_id = NEW.id)`)}
      ${forget('NEW.id')} END`,
    `CREATE TRIGGER waiting_answer_finished AFTER UPDATE OF status ON conversation_requests
      WHEN ${finished} BEGIN ${forgetLater('NEW.id')} END`,
    `CREATE TRIGGER waiting_answer_removed AFTER DELETE ON conversation_requests BEGIN
      ${forget('OLD.id')}
      ${forgetLater('OLD.id')} END`,
    ...Object.entries(recordTables)
      .filter(([table]) => present.has(table))
      .map(([table, kinds]) => deleted(table, kinds, recordDeleted)),
    ...Object.entries(resultTables)
      .filter(([table]) => present.has(table))
      .map(([table, kinds]) =>
        // The deletion of a memory decides itself about unknown readers.
        deleted(
          table,
          kinds,
          table === 'agent_memory_records' ? '' : recordDeleted,
        ),
      ),
    // A source removal can mark a surviving reviewed memory as withdrawn for
    // future reads. Only exact memory retirement closes an already-read memory.
    // Prefer typed reads over their duplicate identity aliases.
    ...(present.has('source_deletion_tombstones')
      ? [
          `CREATE TRIGGER waiting_answer_source_deleted AFTER INSERT ON source_deletion_tombstones
      WHEN NEW.source_id NOT GLOB 'generated-artifact:*' BEGIN
      ${closeReaders(`s.record_kind <> 'reviewed_memory' AND (
        s.record_kind <> 'identity' OR NOT EXISTS (
          SELECT 1 FROM ${sources} typed WHERE typed.artifact_id = s.artifact_id
          AND typed.record_id = s.record_id AND typed.record_kind <> 'identity'
        )) AND (${recordMarkedDeleted('s.record_id', 's.record_kind')})`)}
      ${recordDeleted} END`,
        ]
      : []),
  ]);
}

/** The app installs the tables at startup. Before that, nothing is recorded. */
const installed = async (tx: SqlExecutor) => (await tablesIn(tx)).has(reads);

/** Record what a stopping answer read, in the transaction that saves how to
 * continue it. Without `answer` its reads are not known. */
export async function saveWaitingReads(
  tx: SqlExecutor,
  requestId: string,
  answer: AnswerReads | undefined,
) {
  if (!(await installed(tx))) return;
  await tx.execute(`DELETE FROM ${reads} WHERE request_id = ?`, [requestId]);
  if (!answer) return;
  await tx.execute(`INSERT INTO ${reads} (request_id) VALUES (?)`, [requestId]);
  await tx.execute(
    `INSERT OR IGNORE INTO ${sources} (artifact_id, record_kind, record_id)
     SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)`,
    [requestId, JSON.stringify(answer.records)],
  );
  for (const { scope, measurementKinds, mutationGeneration } of answer.periods)
    await appendConversationPeriod(
      tx,
      requestId,
      scope,
      periods,
      measurementKinds,
      mutationGeneration,
    );
}

/** Call in the transaction that saves a snapshot. A record can be deleted while
 * the answer runs. The answer goes on, but nothing that holds the record is
 * stored for a later start. The deletion of a record that it did not read
 * changes nothing. */
export async function refuseSnapshotOfDeletedRecord(
  tx: SqlExecutor,
  requestId: string,
  answer: AnswerReads | undefined,
) {
  if (!answer || !(await installed(tx))) return;
  if (await readRecordsDeleted(tx, answer, requestId))
    throw new Error('The snapshot holds a deleted record.');
}

/** Call when an answer stops to wait, before its request does. An answer that
 * read a record which was deleted while it ran cannot continue, also not in the
 * same run of the app. When nothing says what it read, any deletion while it
 * ran counts. */
export async function closeAnswerOverDeletedRecord(
  tx: SqlExecutor,
  requestId: string,
  answer: AnswerReads | undefined,
) {
  if (!(await installed(tx))) return;
  const closes = answer
    ? (await readRecordsDeleted(tx, answer, requestId)) !== false
    : (
        await tx.execute(
          `SELECT 1 FROM typed_deletion_markers WHERE marker_table = '${emptiedAtStart}' AND source_id = ?`,
          [requestId],
        )
      ).rows.length > 0;
  if (closes) await closeWaitingAnswer(tx, requestId);
}

/** Mark this request closed to continuation. An interrupted request is erased by the mark trigger. */
export function closeWaitingAnswer(tx: SqlExecutor, requestId: string) {
  return tx.execute(close('SELECT ? AS id').replace(/;$/u, ''), [requestId]);
}

/** The person deleted a record that a waiting answer had read. */
export class ReadRecordDeletedError extends Error {}

/** Whether the stored work of a waiting answer was erased for a deletion. */
export async function readRecordDeleted(tx: SqlExecutor, requestId: string) {
  const { rows } = await tx.execute(
    `SELECT 1 FROM conversation_operation_journal WHERE request_id = ?1 AND status = 'invalidated'
       AND EXISTS (SELECT 1 FROM conversation_requests r WHERE r.id = ?1 AND ${openAnswers})
     ${(await hasPeriodRecordMarks(tx)) ? `UNION ALL SELECT 1 WHERE ${isClosed('?1')}` : ''} LIMIT 1`,
    [requestId],
  );
  return rows.length > 0;
}
