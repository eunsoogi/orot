import type { DerivedReportWithdrawal } from './types';
import type { Memory, Embedder, RecallOptions } from 'rememori';
import { openMemoryEngine } from './openMemoryEngine';
import type { AgentMemoryHit, AgentMemoryInput, AgentMemoryStorageAdapter } from './types';
import type { AgentMemoryService, AgentMemorySourceRemovalResult } from './service';
import { commitMemoryWriteBatch, writeMemory } from './memoryWrites';
import { readMemoryById, readMemoryByKey, recordsForKey } from './memoryKeys';
import { forgetAllPersistedRecords } from './allMemoryDeletion';
import { recallHits } from './recallHits';
import { provenanceFrom } from './validation';
import {
  observeRemoval,
  runSourceRemovalBatch,
  timeRemoval,
  type RemovalObserver,
} from './sourceRemovalObservation';
export class LocalAgentMemory implements AgentMemoryService {
  private engine: Memory | null = null;
  private tail: Promise<void> = Promise.resolve();
  private closed = false;
  private removedSourceIds = new Set<string>();
  private invalidatedSourceIds = new Set<string>();
  private quarantineRevision = '';
  private readonly indexedIds = new Set<string>();
  /** The rows that the store held when a search last read the index, also hidden ones. */
  private knownIds: ReadonlySet<string> | undefined;
  constructor(
    private readonly embedder: Embedder,
    private readonly storage: AgentMemoryStorageAdapter,
    private readonly globalStorage: AgentMemoryStorageAdapter = storage,
  ) {}

  async open(): Promise<void> {
    this.removedSourceIds = new Set(await this.storage.listRemovedSourceIds());
    this.invalidatedSourceIds = new Set(await this.storage.listInvalidatedSourceIds());
    this.quarantineRevision = (await this.storage.listQuarantineRevision?.()) ?? '';
    this.engine = await openMemoryEngine(this.embedder, this.storage, this.indexedIds);
  }

  getByKey(memoryKey: string): Promise<Omit<AgentMemoryHit, 'score'> | null> {
    return this.enqueue(() => readMemoryByKey(this.storage, memoryKey));
  }

  getById(memoryId: string): Promise<Omit<AgentMemoryHit, 'score'> | null> {
    return this.enqueue(() => readMemoryById(this.storage, memoryId));
  }

  forgetByKey(memoryKey: string): Promise<boolean> {
    return this.enqueue(async () => {
      const records = await recordsForKey(this.storage, memoryKey);
      if (!records.length) return false;
      return this.runBatch(async () => {
        const engine = await this.getEngine();
        for (const record of records) await engine.forget(record.id);
        return true;
      });
    });
  }

  remember(input: AgentMemoryInput, writeContext?: unknown): Promise<string> {
    return this.enqueue(() => this.write(input, writeContext));
  }

  update(input: AgentMemoryInput): Promise<string> {
    return this.enqueue(() => this.write(input));
  }

  recall(
    query: string,
    options: Pick<RecallOptions, 'limit' | 'tags' | 'minSimilarity'> = {},
  ): Promise<AgentMemoryHit[]> {
    return this.enqueue(async () => {
      if (!query.trim()) throw new Error('A non-empty memory query is required.');
      // Transcript corrections can arrive while this memory engine remains open.
      const invalidatedSourceIds = new Set([
        ...(await this.storage.listInvalidatedSourceIds()),
        ...(await this.storage.listRemovedSourceIds()),
      ]);
      await this.refreshFilters(invalidatedSourceIds);
      const hits = await (await this.getEngine()).recall(query, { ...options, graph: false });
      // A deletion may commit while ranking is in flight; never return that stale page.
      if (((await this.storage.listQuarantineRevision?.()) ?? '') !== this.quarantineRevision) {
        await this.refreshFilters(invalidatedSourceIds);
        return [];
      }
      const stored = await this.storedIds();
      return recallHits(hits, invalidatedSourceIds, (id) => !stored || stored.has(id));
    });
  }

  forget(memoryId: string): Promise<boolean> {
    return this.enqueue(async () => {
      const records = await this.storage.listRecords();
      if (!records.some((record) => record.id === memoryId)) return false;
      return this.runBatch(async () => (await this.getEngine()).forget(memoryId));
    });
  }

  forgetBySourceId(sourceId: string): Promise<number> {
    return this.enqueue(async () => {
      const normalizedId = sourceId.trim();
      if (!normalizedId) throw new Error('A source identifier is required.');
      const records = await this.storage.listRecords();
      const ids = records
        .filter((record) => provenanceFrom(record.meta)?.sourceIds.includes(normalizedId))
        .map((record) => record.id);
      if (ids.length === 0) return 0;
      return this.runBatch(async () => {
        const engine = await this.getEngine();
        let forgotten = 0;
        for (const id of ids) if (await engine.forget(id)) forgotten += 1;
        return forgotten;
      });
    });
  }

  forgetAll(localRecordIds: readonly string[] = []): Promise<number> {
    return this.enqueue(async () => {
      const result = await this.runBatch(async () =>
        forgetAllPersistedRecords(this.globalStorage, localRecordIds),
      );
      // Global deletion bypasses the scoped index; rebuild it from the authoritative store.
      this.engine = null;
      for (const referenceId of result.referenceIds) this.removedSourceIds.add(referenceId);
      return result.memoriesDeleted;
    });
  }

  removeSource(
    sourceId: string,
    deleteSourceRecord: () => Promise<boolean>,
    dependentReferenceIds: readonly string[] = [],
    typedReferences?: readonly { id: string; kind: string }[],
    observe?: RemovalObserver,
    onDerivedWithdrawal?: (withdrawal: DerivedReportWithdrawal) => void,
  ): Promise<AgentMemorySourceRemovalResult> {
    observeRemoval(observe, 'queue', 'begin');
    return this.enqueue(async () => {
      observeRemoval(observe, 'queue', 'success');
      const { deletionFences, memoriesDeleted, derivedWithdrawal } = await runSourceRemovalBatch({
        sourceId,
        dependentReferenceIds,
        typedReferences,
        observe,
        captureDerivedWithdrawal: Boolean(onDerivedWithdrawal),
        storage: this.storage,
        getEngine: () => this.getEngine(),
        runBatch: (operation) => this.runBatch(operation, undefined, observe),
      });
      // A native cascade bypasses speculative engine mutation; reload lazily from durable rows.
      if (this.storage.commitSourceCascade) this.engine = null;
      for (const referenceId of deletionFences) this.removedSourceIds.add(referenceId);
      if (derivedWithdrawal) onDerivedWithdrawal?.(derivedWithdrawal);
      const sourceDeleted = await deleteSourceRecord();
      return { sourceDeleted, memoriesDeleted, ...(derivedWithdrawal && { derivedWithdrawal }) };
    });
  }

  close(): Promise<void> {
    return this.enqueue(async () => {
      if (this.closed) return;
      this.closed = true;
      await (await this.getEngine()).close();
      this.engine = null;
    }, true);
  }

  private write(input: AgentMemoryInput, writeContext?: unknown): Promise<string> {
    return writeMemory(
      input,
      this.storage,
      this.removedSourceIds,
      () => this.getEngine(),
      (operation) => this.runBatch(operation, writeContext),
    );
  }

  private async runBatch<T>(
    operation: () => Promise<T>,
    writeContext?: unknown,
    observe?: RemovalObserver,
  ): Promise<T> {
    this.storage.beginBatch();
    try {
      const result = await operation();
      await timeRemoval(observe, 'commit', () =>
        commitMemoryWriteBatch(this.storage, result, writeContext),
      );
      return result;
    } catch (error) {
      this.storage.rollbackBatch();
      this.engine = null;
      await this.getEngine();
      throw error;
    }
  }

  private async getEngine(): Promise<Memory> {
    if (!this.engine)
      this.engine = await openMemoryEngine(this.embedder, this.storage, this.indexedIds);
    return this.engine;
  }

  private async storedIds(): Promise<ReadonlySet<string> | undefined> {
    return this.storage.listStoredIds && new Set(await this.storage.listStoredIds());
  }

  // Rebuild before ranking so hidden records cannot consume a limited result page.
  private async refreshFilters(invalidatedSourceIds: Set<string>): Promise<void> {
    const revision = (await this.storage.listQuarantineRevision?.()) ?? '';
    const changed =
      invalidatedSourceIds.size !== this.invalidatedSourceIds.size ||
      [...invalidatedSourceIds].some((id) => !this.invalidatedSourceIds.has(id));
    // Removing a visit question deletes its memories in SQL, past this index, and
    // an undo in a conversation brings one back in the same way.
    const stored = await this.storedIds();
    const deleted = stored !== undefined && [...this.indexedIds].some((id) => !stored.has(id));
    const added =
      stored !== undefined &&
      [...stored].some((id) => !this.indexedIds.has(id) && !this.knownIds?.has(id));
    if (!changed && !deleted && !added && revision === this.quarantineRevision) return;
    const previous = this.engine;
    this.engine = null;
    if (previous) await previous.close();
    this.knownIds = stored;
    this.engine = await openMemoryEngine(this.embedder, this.storage, this.indexedIds);
    this.quarantineRevision = revision;
    this.invalidatedSourceIds = invalidatedSourceIds;
  }

  private enqueue<T>(operation: () => Promise<T>, allowClosed = false): Promise<T> {
    const result = this.tail.then(async () => {
      if (this.closed && !allowClosed) throw new Error('Agent memory is closed.');
      return operation();
    });
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
