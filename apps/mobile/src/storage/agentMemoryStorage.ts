import {
  memoryParentAvailable,
  memoryParentQuarantineSources,
  unavailableMemoryMetadata,
} from './agentMemoryParentQuarantine';
import { observeDatabaseOwner } from './databaseOwnerDiagnostics';
import { notifyCommittedAgentMemoryVisibility } from './agentMemoryVisibilityEvents';
import { commitAgentMemoryWrites } from './agentMemoryStorageWrites';
import {
  createScopedAgentMemoryCascade,
  type PendingBatch,
} from './agentMemorySourceCascade';
import type { SqlDatabase } from '@orot/storage';
import {
  checkSavedMemoryReadOwner,
  selectedSavedMemoryExecutor,
} from './savedMemoryReadScope';
import { listNotesWithoutConversation } from './conversationNoteSources';
import { listInvalidatedHealthPeriods } from './healthPeriodDependencies';
import {
  deletedSymptomIds,
  listAllMemoryRecords,
  referencesDeletedSymptom,
} from './agentMemorySymptomQuarantine';
import { savedAgentMemoryRevision } from './savedAgentMemoryRevision';
import { compactAgentMemory } from './agentMemoryCompaction';
import { exactAgentMemoryDeletionRevision } from './agentMemoryDeletionMarkers';
import type {
  AgentMemoryStorageAdapter,
  PersistedMemoryRecord,
} from '@orot/agent-memory';
import {
  decodeAgentMemoryRecord,
  listSupersededTranscriptRevisionIds,
  listRemovedAgentMemorySourceIds,
  referencesAnySource,
} from './agentMemoryStorageRecords';
import { ensureAgentMemorySchema } from './agentMemorySchema';
import {
  settleBeforeRead,
  settleRemovedMemorySources,
} from './agentMemoryWithdrawal';
/** Persists only Rememori records inside the app's existing SQLCipher database. */
export class SqlCipherAgentMemoryStorage implements AgentMemoryStorageAdapter {
  private tableReady: Promise<void> | null = null;
  private pending: PendingBatch | null = null;
  readonly commitSourceCascade: ReturnType<
    typeof createScopedAgentMemoryCascade
  >;

  constructor(
    private readonly database: SqlDatabase,
    private readonly observeAdmitted?: (id: string, serialized: string) => void,
    private readonly selectedReadCurrent?: () => boolean,
  ) {
    this.commitSourceCascade = createScopedAgentMemoryCascade(
      this,
      database,
      () => this.ensureTable(),
    );
  }

  async load(): Promise<PersistedMemoryRecord[]> {
    checkSavedMemoryReadOwner(this.selectedReadCurrent);
    await this.ensureTable();
    checkSavedMemoryReadOwner(this.selectedReadCurrent);
    const retained: PersistedMemoryRecord[] = [];
    let changed = false;
    await this.database.transaction(executor =>
      observeDatabaseOwner('memory', async () => {
        const tx = selectedSavedMemoryExecutor(
          executor,
          this.selectedReadCurrent,
        );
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
            if (row.id === record.id && typeof row.record_json === 'string')
              this.observeAdmitted?.(record.id, row.record_json);
          }
        }
      }),
    );
    if (changed) notifyCommittedAgentMemoryVisibility(this.database);
    checkSavedMemoryReadOwner(this.selectedReadCurrent);
    return retained;
  }

  listRecords = () => this.load();
  listAllRecordsForPurge = async () => {
    await this.ensureTable();
    return listAllMemoryRecords(this.database);
  };

  async append(record: PersistedMemoryRecord): Promise<void> {
    if (this.pending) {
      this.pending.writes.set(record.id, record);
      return;
    }
    await this.executeWrites(new Map([[record.id, record]]), new Set());
  }

  async tombstone(id: string): Promise<void> {
    if (this.pending) {
      this.pending.writes.set(id, null);
      return;
    }
    await this.executeWrites(new Map([[id, null]]), new Set());
  }

  async compact(records: PersistedMemoryRecord[]): Promise<void> {
    if (this.pending)
      throw new Error('Cannot compact agent memory during a write batch.');
    await this.ensureTable();
    let changed = false;
    await this.database.transaction(async transaction => {
      changed = await compactAgentMemory(transaction, records);
    });
    if (changed) notifyCommittedAgentMemoryVisibility(this.database);
  }

  async listRemovedSourceIds(): Promise<string[]> {
    await this.ensureTable();
    return listRemovedAgentMemorySourceIds(this.database);
  }

  async listInvalidatedSourceIds(): Promise<string[]> {
    await this.ensureTable();
    // Period deletion can fence a derived version while the Rememori engine is already open.
    // Refreshing through the existing invalidation port prevents its cached text from resurfacing.
    return [
      ...new Set([
        ...(await listSupersededTranscriptRevisionIds(this.database)),
        ...(await listInvalidatedHealthPeriods(this.database)),
        ...(await listNotesWithoutConversation(this.database)),
      ]),
    ];
  }

  listQuarantineRevision = async () => {
    await this.ensureTable();
    // Settle first: a withdrawal between two revisions of one list read would
    // look like a change during that read.
    if (await settleBeforeRead(this.database))
      notifyCommittedAgentMemoryVisibility(this.database);
    return savedAgentMemoryRevision(this.database);
  };
  async listUnavailableMetadata() {
    checkSavedMemoryReadOwner(this.selectedReadCurrent);
    await this.ensureTable();
    return unavailableMemoryMetadata(
      selectedSavedMemoryExecutor(this.database, this.selectedReadCurrent),
      this.observeAdmitted,
    );
  }
  async markSourceRemoved(
    sourceId: string,
    kinds?: readonly string[],
  ): Promise<void> {
    const normalizedId = sourceId.trim();
    if (!normalizedId) throw new Error('A source identifier is required.');
    if (this.pending) {
      this.pending.removedSourceIds.add(normalizedId);
      const prior = this.pending.removedKinds.get(normalizedId);
      const seen = this.pending.removedKinds.has(normalizedId);
      const merged =
        !kinds || (seen && !prior)
          ? undefined
          : [...new Set([...(prior ?? []), ...kinds])];
      this.pending.removedKinds.set(normalizedId, merged);
      return;
    }
    await this.executeWrites(
      new Map(),
      new Set([normalizedId]),
      new Map([[normalizedId, kinds]]),
    );
  }

  beginBatch(): void {
    if (this.pending)
      throw new Error('An agent-memory write batch is already open.');
    this.pending = {
      writes: new Map(),
      removedSourceIds: new Set(),
      removedKinds: new Map(),
    };
  }

  async commitBatch(
    witness?: Parameters<AgentMemoryStorageAdapter['commitBatch']>[0],
  ): Promise<void> {
    if (!this.pending) throw new Error('No agent-memory write batch is open.');
    const batch = this.pending;
    await this.executeWrites(
      batch.writes,
      batch.removedSourceIds,
      batch.removedKinds,
      witness,
    );
    this.pending = null;
  }

  rollbackBatch(): void {
    this.pending = null;
  }

  /** secureDatabase.ts owns the connection; adapters cannot close it. */
  close = async () => {};

  private async ensureTable(): Promise<void> {
    this.tableReady ??= ensureAgentMemorySchema(this.database).catch(error => {
      this.tableReady = null;
      throw error;
    });
    await this.tableReady;
  }

  private async executeWrites(
    writes: Map<string, PersistedMemoryRecord | null>,
    removedSourceIdsToAdd: Set<string>,
    removedKinds = new Map<string, readonly string[] | undefined>(),
    witness?: Parameters<AgentMemoryStorageAdapter['commitBatch']>[0],
  ): Promise<void> {
    await this.ensureTable();
    const { changed } = await commitAgentMemoryWrites(
      this.database,
      writes,
      removedSourceIdsToAdd,
      removedKinds,
      witness,
    );
    if (changed) notifyCommittedAgentMemoryVisibility(this.database);
  }
}
