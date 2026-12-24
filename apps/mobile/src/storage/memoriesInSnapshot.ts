import type { EvidenceBatch } from '@orot/agent-runtime';
import type { SqlExecutor } from '@orot/storage';
import type { EvidenceRegistrySnapshot } from '../aiFeatures/integration/evidenceRegistrySnapshot';
import { readMemories } from '../aiFeatures/integration/readMemories';
import { retiredAgentMemoryIds } from './agentMemoryDeletionMarkers';

/** The memories that a request read, by the private snapshot that continues it. */
export function memoriesInSnapshot(reconstruction: unknown) {
  const { registry, evidenceBatches } = (reconstruction ?? {}) as {
    registry?: EvidenceRegistrySnapshot;
    evidenceBatches?: readonly EvidenceBatch[];
  };
  return readMemories(registry?.entries ?? [], evidenceBatches ?? []);
}

/** Call in the transaction that saves a snapshot: the person can delete a
 * memory after the snapshot was put together, and it must not be saved then. */
export async function refuseSnapshotOfDeletedMemory(
  tx: SqlExecutor,
  reconstruction: unknown,
) {
  const memories = memoriesInSnapshot(reconstruction);
  if (!memories.length) return;
  const deleted = await retiredAgentMemoryIds(tx);
  if (memories.some(id => deleted.has(id)))
    throw new Error('The snapshot holds a deleted memory.');
}
