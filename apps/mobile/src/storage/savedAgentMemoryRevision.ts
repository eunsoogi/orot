import type { SqlExecutor } from '@orot/storage';
import { memoryParentQuarantineRevision } from './agentMemoryParentQuarantine';
import { symptomQuarantineRevision } from './agentMemorySymptomQuarantine';
import { exactAgentMemoryDeletionRevision } from './agentMemoryDeletionMarkers';

/** A committed exact deletion invalidates old engine pages without adding any
 * tombstone ID to the untyped filters for underlying health sources. */
export async function savedAgentMemoryRevision(database: SqlExecutor) {
  return JSON.stringify([
    await symptomQuarantineRevision(database),
    await memoryParentQuarantineRevision(database),
    await exactAgentMemoryDeletionRevision(database),
  ]);
}
