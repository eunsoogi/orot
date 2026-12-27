import type { EvidenceBatch } from '@orot/agent-runtime';
import type { SqlExecutor } from '@orot/storage';
import type { EvidenceRegistrySnapshot } from '../aiFeatures/integration/evidenceRegistrySnapshot';
import { readMemories } from '../aiFeatures/integration/readMemories';
import { unusableAgentMemoryIds } from './agentMemoryDeletionMarkers';

/** The memories that a request read, by the private snapshot that continues it. */
export function memoriesInSnapshot(reconstruction: unknown) {
  const { registry, evidenceBatches } = (reconstruction ?? {}) as {
    registry?: EvidenceRegistrySnapshot;
    evidenceBatches?: readonly EvidenceBatch[];
  };
  return readMemories(registry?.entries ?? [], evidenceBatches ?? []);
}

/** Call in the transaction that saves a snapshot: the person can delete a
 * memory, or its source can go, after the snapshot was put together. Nothing may
 * continue from it then. */
export async function refuseSnapshotOfUnusableMemory(
  tx: SqlExecutor,
  reconstruction: unknown,
) {
  const memories = memoriesInSnapshot(reconstruction);
  if (!memories.length) return;
  const unusable = await unusableAgentMemoryIds(tx);
  if (memories.some(id => unusable.has(id)))
    throw new Error('The snapshot holds an unusable memory.');
}
