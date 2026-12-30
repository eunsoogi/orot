import type { SqlDatabase } from '@orot/storage';
import type { PersistedMemoryRecord } from '@orot/agent-memory';
import { rememberAgentMemoryEvidenceIncarnations } from './agentMemoryEvidenceIncarnation';
import {
  memoryParentAvailable,
  memoryParentQuarantineSources,
} from './agentMemoryParentQuarantine';
import { observeDatabaseOwner } from './databaseOwnerDiagnostics';
import { notifyCommittedAgentMemoryVisibility } from './agentMemoryVisibilityEvents';
import {
  checkSavedMemoryReadOwner,
  selectedSavedMemoryExecutor,
} from './savedMemoryReadScope';
import { listNotesWithoutConversation } from './conversationNoteSources';
import {
  deletedSymptomIds,
  referencesDeletedSymptom,
} from './agentMemorySymptomQuarantine';
import { exactAgentMemoryDeletionRevision } from './agentMemoryDeletionMarkers';
import {
  decodeAgentMemoryRecord,
  referencesAnySource,
} from './agentMemoryStorageRecords';
import { settleRemovedMemorySources } from './agentMemoryWithdrawal';
export async function readAgentMemoryRecords(input: {
  database: SqlDatabase;
  selectedReadCurrent?: () => boolean;
  observeAdmitted?: (id: string, serialized: string) => void;
  ensureTable: () => Promise<void>;
  modelEvidence: boolean;
}): Promise<PersistedMemoryRecord[]> {
  const {
    database,
    selectedReadCurrent,
    observeAdmitted,
    ensureTable,
    modelEvidence,
  } = input;
  checkSavedMemoryReadOwner(selectedReadCurrent);
  await ensureTable();
  checkSavedMemoryReadOwner(selectedReadCurrent);
  const retained: PersistedMemoryRecord[] = [];
  const evidenceRows = modelEvidence
    ? new Map<PersistedMemoryRecord, string>()
    : undefined;
  let changed = false;
  await database.transaction(executor =>
    observeDatabaseOwner('memory', async () => {
      const tx = selectedSavedMemoryExecutor(executor, selectedReadCurrent);
      ({ changed } = await settleRemovedMemorySources(tx));
      const removedSymptoms = await deletedSymptomIds(tx);
      const result = await tx.execute(
        'SELECT id, record_json FROM agent_memory_records ORDER BY id',
      );
      const retired = new Set(await exactAgentMemoryDeletionRevision(tx));
      const parents = await memoryParentQuarantineSources(tx);
      const orphans = new Set(await listNotesWithoutConversation(tx));
      for (const row of result.rows) {
        if (retired.has(row.id)) continue;
        const record = decodeAgentMemoryRecord(row.record_json);
        if (
          referencesDeletedSymptom(record, removedSymptoms) ||
          referencesAnySource(record, orphans)
        )
          continue;
        if (await memoryParentAvailable(tx, record, parents)) {
          retained.push(record);
          if (row.id === record.id && typeof row.record_json === 'string') {
            observeAdmitted?.(record.id, row.record_json);
            evidenceRows?.set(record, row.record_json);
          }
        }
      }
      if (evidenceRows)
        await rememberAgentMemoryEvidenceIncarnations(
          database,
          executor,
          retained,
          evidenceRows,
        );
    }),
  );
  if (changed) notifyCommittedAgentMemoryVisibility(database);
  checkSavedMemoryReadOwner(selectedReadCurrent);
  return retained;
}
