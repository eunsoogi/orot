import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import {
  fingerprint,
  stableJson,
} from '../aiFeatures/integration/evidenceUtils';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { decodeSavedSymptomSummary } from './symptomSummaryStorageCodec';
import {
  archivedHealthSummaryOwner,
  readArchivedHealthSummaryPresentation,
} from './archivedHealthSummaryPresentation';
import { savedReportAccessWithdrawn } from './savedReportDisplayAccess';
import { commitConversationRequest } from './conversationRequestStorage';
import {
  readCanonicalSummaryClock,
  summaryCatalogRevisions,
} from './summaryCatalogRevisions';
import type { HealthSummaryReference } from '../ragConversation/healthSummary';

import { missingWindow, windowLink, saveWindowLink } from './summaryWindowLink';
type Lease = { id: string; version: number };
type Selection = { id: string; lease: Lease };
type Expected = { reference: HealthSummaryReference; revision?: string };

// Restore only the content-free completion edge. Never infer a turn from
// model, date or prose, or promote an interrupted request to completed.
const proof = `SELECT a.result_json, a.created_at, q.question, c.message_id, c.session_id AS linked_session,
 r.result_json AS original,r.created_at AS saved_at,r.model_name,r.id AS summary_id
 FROM conversation_artifacts a
 JOIN conversation_artifact_sessions s ON s.id=a.session_id
 JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=s.generation
 JOIN conversation_requests q ON q.id=a.id AND q.session_id=s.id AND q.session_version=s.version
 JOIN conversation_request_identities i ON i.id=q.id
 LEFT JOIN conversation_completions c ON c.request_id=q.id
 JOIN symptom_summary_runs r ON r.id=json_extract(a.result_json,'$.healthSummary.summaryId')
 WHERE a.id=? AND s.id=? AND s.version=? AND s.hidden=0
 AND q.status='completed' AND q.created_at=a.created_at AND q.interruption_reason IS NULL
 AND q.input_json IS NULL AND q.local_outcome_json IS NULL
 AND NOT EXISTS(SELECT 1 FROM conversation_artifact_removed_sessions WHERE id=s.id)
 AND NOT EXISTS(SELECT 1 FROM conversation_deleted_artifacts WHERE id=a.id)
 AND NOT EXISTS(SELECT 1 FROM conversation_invalid_parents WHERE id=a.id)
 AND NOT EXISTS(SELECT 1 FROM conversation_invalid_summaries WHERE id=r.id)
 AND NOT EXISTS(SELECT 1 FROM conversation_artifact_withdrawn_sources WHERE artifact_id=a.id)
 AND NOT EXISTS(SELECT 1 FROM conversation_request_sources WHERE request_id=a.id)
 AND NOT EXISTS(SELECT 1 FROM conversation_completions WHERE message_id=a.id AND request_id<>a.id)
 AND NOT EXISTS(SELECT 1 FROM source_deletion_tombstones WHERE source_id IN ('generated-artifact:generated_summary:'||r.id,'generated-artifact:generated_conversation:'||a.id))
 AND NOT EXISTS(SELECT 1 FROM agent_memory_removed_sources WHERE source_id IN ('generated-artifact:generated_summary:'||r.id,'generated-artifact:generated_conversation:'||a.id))
 AND NOT EXISTS(SELECT 1 FROM daily_report_revisions WHERE run_id=r.id)`;

async function verify(
  tx: SqlExecutor,
  { id, lease }: Selection,
  expected?: Expected,
) {
  const row = (await tx.execute(proof, [id, lease.id, lease.version])).rows[0];
  if (!row) return;
  const original = decodeSavedSymptomSummary(row.original);
  const patch =
    original &&
    (await windowLink(tx, row.result_json, original, lease.version));
  const artifact = decodeConversationArtifact(patch?.raw ?? row.result_json);
  if (
    !artifact?.healthSummary ||
    artifact.status !== 'complete' ||
    artifact.id !== id ||
    artifact.sessionId !== lease.id ||
    artifact.createdAt !== row.created_at ||
    artifact.question !== row.question ||
    artifact.submittedInput ||
    artifact.dailyReport ||
    artifact.visitQuestions ||
    artifact.possibilityOriginal ||
    artifact.possibilityOverviewOriginal ||
    !original ||
    original.id !== row.summary_id ||
    original.createdAt !== row.saved_at ||
    original.modelName !== row.model_name ||
    (expected &&
      stableJson(expected.reference) !== stableJson(artifact.healthSummary))
  )
    return;
  const owner = archivedHealthSummaryOwner(id, { ...artifact });
  if (!owner || (await savedReportAccessWithdrawn(tx, id))) return;
  const shown = (await readArchivedHealthSummaryPresentation(tx, [owner])).get(
    id,
  );
  const revision = fingerprint(original);
  if (
    shown?.archivedSummaryRevision !== revision ||
    // An unverified period, unknown inputs or a pending symptom deletion; the
    // marker is excluded above.
    (shown.analysis.savedSummary?.status === 'saved' &&
      shown.analysis.savedSummary.sourceChanged) ||
    (expected?.revision && expected.revision !== revision)
  )
    return;
  const completed = row.message_id != null;
  if (completed && (row.message_id !== id || row.linked_session !== lease.id))
    return;
  if (completed && !patch) return { intact: true, artifact, completed, patch };
  if ((await readCanonicalSummaryClock(tx)) === undefined) return;
  const witness = await tx.execute(
    `SELECT revision FROM ${summaryCatalogRevisions} WHERE summary_id=?`,
    [original.id],
  );
  const pins = await tx.execute(
    'SELECT artifact_id,summary_id,revision FROM saved_health_summary_refs WHERE artifact_id=? OR summary_id=?',
    [id, original.id],
  );
  if (
    pins.rows.some(
      p =>
        p.artifact_id !== id ||
        p.summary_id !== original.id ||
        p.revision !== revision,
    )
  )
    return;
  // Pre-counter data needs an independent exact bookmark. A changed or
  // replaced original is never eligible even if its text looks identical.
  if (
    witness.rows.length
      ? witness.rows[0]?.revision !== 1
      : pins.rows.length !== 1
  )
    return;
  const duplicate = await tx.execute(
    `SELECT 1 FROM conversation_artifacts WHERE id<>?
 AND CASE WHEN json_valid(result_json) THEN json_extract(result_json,'$.healthSummary.summaryId')=? ELSE 0 END LIMIT 1`,
    [id, original.id],
  );
  if (duplicate.rows.length) return;
  return {
    artifact,
    patch,
    completed,
    intact: completed && !!patch?.persisted,
  };
}
export async function applyVerifiedWindow(
  tx: SqlExecutor,
  id: string,
  sessionId: string,
  version: number,
  value: Record<string, unknown>,
) {
  if (!missingWindow(value.healthSummary)) return;
  const receipt = await verify(tx, { id, lease: { id: sessionId, version } });
  if (receipt?.intact && receipt.patch?.persisted)
    value.healthSummary = receipt.artifact.healthSummary;
}

export class SummaryProtectionError extends Error {}
type Recovery = 'unavailable' | 'retry' | 'repaired';
// A staged preview may classify the failed read, never commit a repair.
export async function inspectSummaryCompletion(
  database: SqlDatabase,
  selected: Selection,
): Promise<Recovery> {
  let result: Recovery = 'unavailable';
  await database.transaction(async tx => {
    if (await verify(tx, selected)) result = 'retry';
  });
  return result;
}
export async function recoverSummaryCompletion(
  database: SqlDatabase,
  selected: Selection,
  current: () => boolean,
  stillNewest: (tx: SqlExecutor) => Promise<boolean>,
  expected?: Expected,
) {
  const confirm = bindLocalProtectedDataGeneration();
  let result: Recovery = 'unavailable';
  await database.transaction(async tx => {
    if (!current()) throw Error('Summary owner retired');
    const verified = await verify(tx, selected, expected);
    if (!verified) return;
    const { artifact, patch, completed } = verified;
    if (verified.intact) {
      result = 'retry';
      return;
    }
    if (!confirm || !(await confirm())) throw new SummaryProtectionError();
    if (!(await stillNewest(tx)) || !current())
      throw Error('Summary owner retired');
    if (patch && !patch.persisted)
      await saveWindowLink(
        tx,
        selected.id,
        artifact.healthSummary!.summaryId,
        patch.stamp,
      );
    if (!completed)
      await commitConversationRequest(
        tx,
        artifact,
        selected.lease.version,
        'existing',
      );
    await commitConversationRequest(
      tx,
      artifact,
      selected.lease.version,
      'verify-completed',
    );
    if (
      !(await verify(tx, selected, expected))?.intact ||
      !(await stillNewest(tx))
    )
      throw Error('Summary owner changed during recovery');
    if (!(await confirm())) throw new SummaryProtectionError();
    if (!current()) throw Error('Summary owner retired');
    tx.commit();
    result = 'repaired';
  });
  return result as Recovery;
}
