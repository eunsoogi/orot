import { isExactAgentMemoryRetired } from './agentMemoryDeletionMarkers';
import { reportHistoricalMemoryDenial } from '../memory/savedMemoryReadDiagnostics';
import { projectDefaultSavedMemory } from '@orot/agent-memory';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  referencesDeletedSymptom,
  deletedSymptomIds,
} from './agentMemorySymptomQuarantine';
import { reviewedMemoryRevision } from './agentMemoryPeriodAttestation';
import {
  decodeAgentMemoryRecord,
  listSupersededTranscriptRevisionIds,
} from './agentMemoryStorageRecords';
import { openLocalAgentMemoryDatabase } from './secureDatabase';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlement,
} from './protectedReadEpoch';
import { hasHistoricalMemoryRevocation } from './historicalMemoryRevocation';
import { ownsHistoricalVisitMemory } from './historicalVisitMemoryAuthority';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';

type HistoricalMemory = {
  readonly id: string;
  readonly text: string;
  readonly createdAt: number;
};

/** Only the selected detail can request this exact, already-retained local snapshot.
 * Do not return provenance, vectors, or a current-evidence capability to the UI. */
export async function readHistoricalSavedMemory(
  id: string,
  isSelectionCurrent: () => boolean = () => true,
): Promise<HistoricalMemory | null> {
  if (!id || id !== id.trim()) return null;
  const protection = conversationExecutionNative();
  if (!protection?.bridgeAvailable) return null;
  const lifetime = new AbortController();
  const current = () =>
    !lifetime.signal.aborted &&
    protection.currentPhase?.() === 'active' &&
    isSelectionCurrent();
  const confirm = async () => {
    try {
      return (await protection.protectedDataAvailable()) === true;
    } catch {
      return false;
    }
  };
  const unsubscribe = protection.subscribe(event => {
    if (
      event.kind === 'phase' ||
      (event.kind === 'protectedData' && !event.available)
    )
      lifetime.abort();
  });
  try {
    if (!current() || !(await confirm()) || !current()) return null;
    // A cached encrypted handle alone does not prove the device can currently reveal data.
    const database = await openLocalAgentMemoryDatabase();
    if (!current()) return null;
    let deadline: number | undefined;
    const acquireAfterSettlement = async () => {
      // The initial witness and one fresh proof share an admission budget.
      // Settlement proves neither that this owner is still selected nor that
      // the old bytes may be returned.
      deadline ??= performance.now() + 2_500;
      const remaining = deadline - performance.now();
      if (
        remaining <= 0 ||
        !(await awaitIndependentReadSettlement(
          database,
          remaining,
          lifetime.signal,
        )) ||
        !current() ||
        !(await confirm()) ||
        !current() ||
        (await openLocalAgentMemoryDatabase()) !== database ||
        !current() ||
        performance.now() >= deadline
      )
        return undefined;
      return acquireIndependentReadEpoch(database);
    };
    let epoch =
      acquireIndependentReadEpoch(database) ?? (await acquireAfterSettlement());
    if (!epoch) return null;
    // A same-owner commit can retire the witness after the SQLite snapshot
    // settles or during the UIKit check. Never return those first bytes:
    // allow one fresh exact proof, not a retry of missing or revoked content.
    let originalBytes: string | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const original = await readOwnerSnapshotInTransaction(
          database,
          id,
          current,
        );
        if (
          !original ||
          (originalBytes !== undefined && originalBytes !== original.bytes) ||
          !current() ||
          !(await confirm()) ||
          !current()
        )
          return null;
        const currentOwner = await openLocalAgentMemoryDatabase();
        if (database !== currentOwner || !current()) return null;
        if (epoch.current()) return original.detail;
        originalBytes = original.bytes;
      } finally {
        epoch.dispose();
      }
      if (attempt !== 0) return null;
      epoch =
        acquireIndependentReadEpoch(database) ??
        (await acquireAfterSettlement());
      if (!epoch) return null;
    }
    return null;
  } finally {
    lifetime.abort();
    unsubscribe();
  }
}

async function readOwnerSnapshotInTransaction(
  database: SqlDatabase,
  id: string,
  current: () => boolean,
) {
  const read: { result: Awaited<ReturnType<typeof readOwnerSnapshot>> } = {
    result: null,
  };
  await database.transaction(async tx => {
    read.result = await readOwnerSnapshot(tx, id, current);
  });
  return read.result;
}

async function readOwnerSnapshot(
  tx: SqlExecutor,
  id: string,
  current: () => boolean,
) {
  const deny = (stage: Parameters<typeof reportHistoricalMemoryDenial>[0]) =>
    current() ? reportHistoricalMemoryDenial(stage) : null;
  const row = (
    await tx.execute(
      'SELECT m.record_json, q.revision FROM agent_memory_records m JOIN memory_parent_quarantine q ON q.memory_id=m.id WHERE m.id=?',
      [id],
    )
  ).rows;
  if (!row.length) return deny('saved_memory_historical_missing');
  if (await isExactAgentMemoryRetired(tx, id))
    return deny('saved_memory_historical_revoked');
  const bytes = row[0]?.record_json;
  if (typeof bytes !== 'string') return deny('saved_memory_historical_shape');
  const record = decodeAgentMemoryRecord(bytes);
  const snapshot = projectDefaultSavedMemory(record);
  const revision = reviewedMemoryRevision(record);
  if (
    !snapshot ||
    snapshot.id !== id ||
    snapshot.kind !== 'reviewed_interaction' ||
    snapshot.provenance.reviewState !== 'human_reviewed' ||
    !snapshot.provenance.sourceIds.length ||
    snapshot.provenance.sourceIds.some(value => value !== value.trim())
  )
    return deny('saved_memory_historical_shape');
  if (
    !row.some(value => value.revision === revision) ||
    !(await ownsHistoricalVisitMemory(tx, snapshot, revision))
  )
    return deny('saved_memory_historical_authority');
  const sources = [...snapshot.provenance.sourceIds];
  const superseded = await listSupersededTranscriptRevisionIds(tx);
  if (
    superseded.has(id) ||
    sources.some(source => superseded.has(source)) ||
    referencesDeletedSymptom(record, await deletedSymptomIds(tx)) ||
    (await hasHistoricalMemoryRevocation(tx, id, sources))
  )
    return deny('saved_memory_historical_revoked');
  return {
    bytes,
    detail: { id, text: snapshot.text, createdAt: snapshot.createdAt },
  };
}
