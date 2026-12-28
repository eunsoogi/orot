import { replaceTriggerDefinition } from './triggerDefinition';
import { transcriptCorrection } from './citedSourceChanges';
import { retainCitingReports } from './conversationSourceWithdrawals';
import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import { onReviewedMemoryDeletion } from './reviewedMemoryDeletion';
import { healthObservationQuantityCorrection } from './healthObservationQuantityCorrection';
import {
  jsonValueChangedPredicate,
  memoryContentChangedPredicate,
} from './memoryContentChange';
import { setupVisitConversationRecordGuards } from './visitConversationRecordGuards';

/** Attest observed in-place quantity corrections for committed reports. Any
 * other edit, and the deletion of a cited record by the person or by Apple
 * Health sync, keeps those reports too, but closes them to new use. */
export async function setupConversationRecordGuards(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS conversation_quantity_corrections (
    artifact_id TEXT NOT NULL, record_id TEXT NOT NULL,
    PRIMARY KEY (artifact_id, record_id)) WITHOUT ROWID`);
  // Receipts cannot follow a replacement source row or a reindexed artifact.
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS conversation_quantity_source_inserted
    AFTER INSERT ON health_observations BEGIN
      DELETE FROM conversation_quantity_corrections WHERE record_id = NEW.id; END`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS conversation_quantity_edge_removed
    AFTER DELETE ON conversation_artifact_sources WHEN OLD.record_kind = 'health_observation' BEGIN
      DELETE FROM conversation_quantity_corrections WHERE artifact_id = OLD.artifact_id AND record_id = OLD.record_id; END`);

  // A cited meal is only its recorded time, so a menu edit keeps the citation.
  const citedMeal = "s.record_kind = 'meal_record' AND s.record_id = OLD.id";
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_source_removed_meal_record AFTER DELETE ON meal_entries BEGIN
    ${retainCitingReports(citedMeal)} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_source_changed_meal_record AFTER UPDATE ON meal_entries
    WHEN OLD.id IS NOT NEW.id OR OLD.effective_at IS NOT NEW.effective_at BEGIN
    ${retainCitingReports(citedMeal)} END`,
  );
  await setupVisitConversationRecordGuards(tx);
  for (const [kind, { table }] of Object.entries(STORAGE_TABLES)) {
    const cited = `s.record_kind = '${kind}' AND s.record_id = OLD.id`;
    // A deleted cited row keeps the saved report, like an edited one. An
    // ordinary answer stays too and withdraws that evidence.
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER conversation_source_removed_${kind} AFTER DELETE ON ${table} BEGIN
      ${retainCitingReports(cited)} END`,
    );
    const quantity = kind === 'health_observation';
    const committedDisplay = `SELECT 1 FROM conversation_artifacts a
      JOIN conversation_completions c
        ON c.message_id = a.id AND c.request_id = a.id AND c.session_id = a.session_id
      WHERE a.id = s.artifact_id AND CASE WHEN json_valid(a.result_json) THEN
        json_type(a.result_json, '$.possibilityOriginal') = 'object' OR
        json_type(a.result_json, '$.visitQuestions') = 'object' ELSE 0 END`;
    const correctionExists = `EXISTS (
      SELECT 1 FROM conversation_quantity_corrections q
      WHERE q.artifact_id = s.artifact_id AND q.record_id = s.record_id)`;
    // The enclosing record UPSERT overrides a trigger's conflict policy.
    // Exclude existing receipts before inserting so corrections can repeat.
    const recordedCorrection = quantity
      ? `INSERT INTO conversation_quantity_corrections
          SELECT s.artifact_id, s.record_id FROM conversation_artifact_sources s
          WHERE s.record_kind = 'health_observation' AND s.record_id = OLD.id
            AND (${healthObservationQuantityCorrection})
            AND EXISTS (${committedDisplay}) AND NOT ${correctionExists};`
      : '';
    // Appointment edits use their existing same-ID display contract.
    const preserveDisplay = quantity
      ? `AND NOT ((${healthObservationQuantityCorrection}) AND ${correctionExists})`
      : kind === 'appointment'
        ? `AND NOT EXISTS (${committedDisplay})`
        : '';
    const timeChanged = quantity
      ? 'OR OLD.effective_at IS NOT NEW.effective_at'
      : '';
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER conversation_source_changed_${kind} AFTER UPDATE ON ${table}
      WHEN OLD.id IS NOT NEW.id ${timeChanged} OR ${jsonValueChangedPredicate('OLD.payload_json', 'NEW.payload_json')} BEGIN
      ${recordedCorrection}
      ${retainCitingReports(`${cited} AND (OLD.id IS NOT NEW.id OR (1 ${preserveDisplay}))`)} END`,
    );
  }
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_source_removed_manual_history AFTER DELETE ON manual_history_entries BEGIN
    ${retainCitingReports("s.record_kind = 'manual_history' AND s.record_id = OLD.id")} END`,
  );
  // A corrected transcript sentence keeps its row, and so does what was made
  // from it, so no trigger above sees the correction.
  const corrected = transcriptCorrection('s.');
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_transcript_corrected AFTER ${corrected.event} WHEN ${corrected.when} BEGIN
    ${retainCitingReports(corrected.cited)} END`,
  );
  for (const event of ['INSERT', 'UPDATE'])
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER conversation_source_stale_${event.toLowerCase()} AFTER ${event} ON transcript_artifact_staleness BEGIN
      ${retainCitingReports('s.record_kind = NEW.artifact_kind AND s.record_id = NEW.artifact_id')} END`,
    );
  const citedMemory = (id: string) =>
    retainCitingReports(
      `s.record_kind = 'reviewed_memory' AND s.record_id = ${id}`,
    );
  await onReviewedMemoryDeletion(
    tx,
    'conversation_source_removed_reviewed_memory',
    citedMemory,
  );
  // Vector or ranking changes leave source content unchanged; text or metadata changes close it to new use.
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_memory_changed AFTER UPDATE ON agent_memory_records
    WHEN OLD.id IS NOT NEW.id OR ${memoryContentChangedPredicate()} BEGIN
    ${citedMemory('OLD.id')} END`,
  );
}
