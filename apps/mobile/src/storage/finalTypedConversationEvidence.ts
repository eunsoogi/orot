import type { SqlExecutor } from '@orot/storage';
import type { ConversationArtifact } from './conversationArtifactTypes';
import { ownedTransactionReadEpoch } from './guardedRecordTransaction';
import {
  isReusableTypedKind,
  retainedRecordKey,
  withFinalTypedRows,
} from './retainedRecordRows';

/** Late proof is limited to complete, directly typed evidence with overlapping
 * rows. Parent traversal, mixed/incomplete lineage and legacy adapters keep
 * their original validation order. */
export function canProveFinalTypedEvidence(
  tx: SqlExecutor,
  artifact: ConversationArtifact,
) {
  if (
    ownedTransactionReadEpoch(tx) === undefined ||
    artifact.status !== 'complete' ||
    artifact.dailyReport ||
    artifact.submittedInput ||
    artifact.treatmentContext ||
    artifact.historicalDialogueParents?.length
  )
    return false;
  const seen = new Set<string>();
  let duplicate = false;
  for (const source of artifact.sources) {
    if (
      !('records' in source) ||
      source.reference.sourceKind !== 'personal_record' ||
      !source.records.length
    )
      return false;
    const keys = new Set<string>();
    for (const record of source.records) {
      if (!isReusableTypedKind(record.kind)) return false;
      const key = retainedRecordKey(record);
      if (seen.has(key)) duplicate = true;
      keys.add(key);
    }
    for (const key of keys) seen.add(key);
  }
  return duplicate;
}

/** Seal the proof after all owned writes. SQLite's writer lock excludes other
 * connections until settlement, and native ownership excludes sibling work on
 * this handle. Any SQL mutation during the proof invalidates all reused rows. */
export async function proveFinalTypedEvidence(
  tx: SqlExecutor,
  validate: () => Promise<void>,
  commit: () => void,
) {
  const epoch = ownedTransactionReadEpoch(tx);
  if (epoch === undefined)
    throw new Error('Conversation evidence ownership was lost.');
  await withFinalTypedRows(tx, validate);
  if (ownedTransactionReadEpoch(tx) !== epoch)
    throw new Error('Conversation evidence changed during final validation.');
  // Join the last epoch and cancellation checks to the synchronous native
  // COMMIT. Returning to the async driver first would reopen revocation.
  commit();
}
