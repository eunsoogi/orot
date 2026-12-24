import type { EvidenceReference } from '@orot/agent-runtime';
import { unusableAgentMemoryIds } from './agentMemoryDeletionMarkers';
import { memoryParentAvailable } from './agentMemoryParentQuarantine';
import {
  visitRecordOutlivedSource,
  type SqlExecutor,
  type ManualHistoryRepository,
} from '@orot/storage';
import type { SavedRecordSummarySource } from '../diseaseHypotheses/savedSummaries';
import { readMealTimeRevision } from '../healthEvidence/mealTimeReceipt';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import {
  deletedSymptomIds,
  referencesDeletedSymptom,
} from './agentMemorySymptomQuarantine';
import { decodeAgentMemoryRecord } from './agentMemoryStorageRecords';
import {
  readRetainedRecordRows,
  retainedRecordKey,
} from './retainedRecordRows';
import { writeTypedFingerprint } from './writeTypedFingerprintScope';
import { currentRetainedTranscriptAncestors } from './retainedTranscriptAncestors';

type RetainedRow = { readonly serialized: string; readonly stale: boolean };

export function requireRetainedRecordPayload(current: RetainedRow | undefined) {
  const serialized = current?.serialized;
  if (typeof serialized !== 'string')
    throw new RetainedSourceInvalidError(
      'A cited source was removed before saving.',
      'deleted',
    );
  return serialized;
}

export function assertRetainedRecordRevision(
  serialized: string,
  revision: string,
  stale: boolean,
  memory = false,
) {
  const parsed = JSON.parse(serialized);
  assertRetainedDigest(
    fingerprint(memory ? { text: parsed.text, meta: parsed.meta } : parsed),
    revision,
    stale,
  );
}

function assertRetainedDigest(
  digest: string,
  revision: string,
  stale: boolean,
) {
  if (digest !== revision)
    throw new RetainedSourceInvalidError(
      'A cited source changed before saving.',
      'changed',
    );
  if (stale)
    throw new RetainedSourceInvalidError('A cited source is stale.', 'stale');
}

/** Apply the same source and quarantine checks to every retained artifact. */
export async function assertRetainedRecordsCurrent(
  tx: SqlExecutor,
  records: SavedRecordSummarySource['records'],
  manualHistory: ManualHistoryRepository,
  reference?: EvidenceReference,
  savedReportId?: string,
) {
  const batch = await readRetainedRecordRows(tx, records);
  // Only symptoms and reviewed memories can reference the legacy symptom quarantine.
  // Read it once per invocation, never once per sensor sample or across transactions.
  const deleted = batch.records.some(
    record =>
      record.kind === 'symptom_entry' || record.kind === 'reviewed_memory',
  )
    ? await deletedSymptomIds(tx)
    : new Set<string>();
  const unusable = batch.records.some(
    record => record.kind === 'reviewed_memory',
  )
    ? await unusableAgentMemoryIds(tx)
    : new Set<unknown>();
  const transcriptAncestors = currentRetainedTranscriptAncestors(
    batch,
    reference,
  );
  for (const record of batch.records) {
    if (record.kind === 'manual_history') {
      const current = await manualHistory.getEvidence(record.id, tx);
      if (!current || fingerprint(current) !== record.revision)
        throw new RetainedSourceInvalidError(
          'A cited source changed before saving.',
          current ? 'changed' : 'deleted',
        );
      continue;
    }
    if (record.kind === 'meal_record') {
      const current = await readMealTimeRevision(tx, record.id);
      if (current !== record.revision)
        throw new RetainedSourceInvalidError(
          'A cited source changed before saving.',
          current ? 'changed' : 'deleted',
        );
      continue;
    }
    // A visit question or answer that outlived its source is kept for display
    // only, so to a result it is as gone as its source.
    if (
      (record.kind === 'visit_question' ||
        record.kind === 'visit_question_record') &&
      (await visitRecordOutlivedSource(tx, record.kind, record.id))
    )
      requireRetainedRecordPayload(undefined);
    const memory = record.kind === 'reviewed_memory';
    // Its row can outlive the person's deletion, or the removal of its source.
    if (memory && unusable.has(record.id))
      requireRetainedRecordPayload(undefined);
    const current = batch.rows.get(retainedRecordKey(record));
    const serialized = requireRetainedRecordPayload(current);
    if (
      (record.kind === 'symptom_entry' && deleted.has(record.id)) ||
      (memory &&
        referencesDeletedSymptom(decodeAgentMemoryRecord(serialized), deleted))
    )
      throw new RetainedSourceInvalidError(
        'A cited source was removed before saving.',
        'deleted',
      );
    if (
      memory &&
      !(await memoryParentAvailable(tx, decodeAgentMemoryRecord(serialized)))
    )
      throw new RetainedSourceInvalidError(
        'The reviewed memory parent is unavailable.',
      );
    const stale =
      current!.stale ||
      (current!.superseded === true &&
        !transcriptAncestors(record.id, serialized));
    // Appointment metadata edits do not replace a saved visit's body.
    if (savedReportId && record.kind === 'appointment' && !stale) continue;
    const correctedDisplay =
      savedReportId && record.kind === 'health_observation' && !stale;
    const digest =
      writeTypedFingerprint(tx, record, serialized) ??
      (correctedDisplay ? fingerprint(JSON.parse(serialized)) : undefined);
    // A saved report can accept a revision mismatch only when its exact
    // dependency survived an observed quantity correction in this database.
    if (
      correctedDisplay &&
      digest !== record.revision &&
      (
        await tx.execute(
          'SELECT 1 FROM conversation_quantity_corrections WHERE artifact_id = ? AND record_id = ?',
          [savedReportId, record.id],
        )
      ).rows.length > 0
    )
      continue;
    if (digest === undefined)
      assertRetainedRecordRevision(serialized, record.revision, stale, memory);
    else assertRetainedDigest(digest, record.revision, stale);
  }
}
