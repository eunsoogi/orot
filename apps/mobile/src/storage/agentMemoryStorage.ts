import {
  memoryParentAvailable,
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
import { listInvalidatedHealthPeriods } from './healthPeriodDependencies';
import {
  deletedSymptomIds,
  listAllMemoryRecords,
  referencesDeletedSymptom,
} from './agentMemorySymptomQuarantine';
import { savedAgentMemoryRevision } from './savedAgentMemoryRevision';
import { compactAgentMemory } from './agentMemoryCompaction';
import { exactAgentMemoryDeletionRevision } from './agentMemoryDeletionMarkers';
import { ensureTypedDeletionMarkers } from './typedDeletionMarkers';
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

const schemaReady = new WeakMap<SqlDatabase, Promise<void>>();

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
  ) {
    this.commitSourceCascade = createScopedAgentMemoryCascade(
      this,
      database,
      () => this.ensureTable(),
    );
  }

  async load(): Promise<PersistedMemoryRecord[]> {
    await this.ensureTable();
    const retained: PersistedMemoryRecord[] = [];
    let changed = false;
    await this.database.transaction(transaction =>
      observeDatabaseOwner('memory', async () => {
        const removedSourceIds = new Set(
          await listRemovedAgentMemorySourceIds(transaction),
        );
        const invalidatedSourceIds =
          await listSupersededTranscriptRevisionIds(transaction);
        const removedSymptoms = await deletedSymptomIds(transaction);
        const result = await transaction.execute(
          'SELECT id, record_json FROM agent_memory_records ORDER BY id',
        );
        const retired = new Set(
          await exactAgentMemoryDeletionRevision(transaction),
        );
        for (const row of result.rows) {
          if (retired.has(row.id)) continue;
          const record = decodeAgentMemoryRecord(row.record_json);
          if (referencesDeletedSymptom(record, removedSymptoms)) continue;
          if (
            referencesAnySource(record, removedSourceIds) ||
            referencesAnySource(record, invalidatedSourceIds)
          ) {
            const deleted = await transaction.execute(
              'DELETE FROM agent_memory_records WHERE id = ?',
              [record.id],
            );
            changed = (deleted.rowsAffected ?? 0) > 0 || changed;
          } else if (await memoryParentAvailable(transaction, record)) {
            retained.push(record);
            if (row.id === record.id && typeof row.record_json === 'string')
              this.observeAdmitted?.(record.id, row.record_json);
          }
        }
      }),
    );
    if (changed) notifyCommittedAgentMemoryVisibility(this.database);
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
      ]),
    ];
  }

  listQuarantineRevision = async () => {
    await this.ensureTable();
    return savedAgentMemoryRevision(this.database);
  };
  async listUnavailableMetadata() {
    await this.ensureTable();
    return unavailableMemoryMetadata(this.database, this.observeAdmitted);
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
      this.pending.removedKinds.set(
        normalizedId,
        !kinds || (seen && !prior)
          ? undefined
          : [...new Set([...(prior ?? []), ...kinds])],
      );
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
    if (!this.tableReady) {
      // Each list read builds a new adapter. Schema setup (tables and marker
      // triggers, including DROP/CREATE TRIGGER writes) runs once per open
      // connection instead of once per read: repeating it made every saved
      // memory read queue several extra statements behind active writers.
      let ready = schemaReady.get(this.database);
      if (!ready) {
        ready = this.database
          .execute(
            'CREATE TABLE IF NOT EXISTS agent_memory_records (id TEXT PRIMARY KEY NOT NULL, record_json TEXT NOT NULL)',
          )
          .then(async () => {
            await this.database.execute(
              'CREATE TABLE IF NOT EXISTS agent_memory_removed_sources (source_id TEXT PRIMARY KEY NOT NULL)',
            );
            await ensureTypedDeletionMarkers(this.database);
          });
        schemaReady.set(this.database, ready);
        ready.catch(() => {
          // A failed setup is retried by the next read, not remembered.
          if (schemaReady.get(this.database) === ready)
            schemaReady.delete(this.database);
        });
      }
      this.tableReady = ready.catch(error => {
        this.tableReady = null;
        throw error;
      });
    }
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
