import {
  ManualHistoryQuerySchema,
  correctManualHistoryEntry,
  createManualHistoryEntry,
  toManualHistoryEvidence,
} from '@orot/domain';
import type {
  ManualHistoryCorrectionInput,
  ManualHistoryCreateInput,
  ManualHistoryEntry,
  ManualHistoryEvidence,
  ManualHistoryQuery,
} from '@orot/domain';
import {
  decodeManualHistoryRow,
  insertManualHistoryEntry,
  readManualHistoryEntry,
  readSuccessor,
} from './manualHistoryPersistence';
import {
  manualHistoryListSql,
  readManualHistoryEvidenceLanes,
  type ManualHistoryEvidenceLaneReader,
} from './manualHistoryEvidenceLanes';
import type { SqlDatabase, SqlExecutor } from './sql';

export type NewManualHistoryEntry = Omit<
  ManualHistoryCreateInput,
  'id' | 'recordedAt' | 'ingestedAt' | 'supersedesId' | 'correctionNote'
>;

type OnDelete = (ids: readonly string[]) => Promise<void>;

export interface ManualHistoryRepository {
  list(query?: ManualHistoryQuery): Promise<ManualHistoryEntry[]>;
  get(id: string): Promise<ManualHistoryEntry | null>;
  create(input: NewManualHistoryEntry): Promise<ManualHistoryEntry>;
  correct(
    id: string,
    input: ManualHistoryCorrectionInput,
    captureInserted?: (transaction: SqlExecutor, successorId: string) => Promise<void>,
    admitOriginal?: (transaction: SqlExecutor) => Promise<boolean>,
  ): Promise<ManualHistoryEntry>;
  history(id: string, transaction?: SqlExecutor): Promise<ManualHistoryEntry[]>;
  delete(id: string, transaction?: SqlExecutor, after?: OnDelete): Promise<boolean>;
  listEvidence(
    query?: Omit<ManualHistoryQuery, 'includeSuperseded'>,
  ): Promise<ManualHistoryEvidence[]>;
  /** Optional for read-only adapters that only implement individual evidence reads. */
  listEvidenceLanes?: ManualHistoryEvidenceLaneReader;
  getEvidence(id: string, transaction?: SqlExecutor): Promise<ManualHistoryEvidence | null>;
}

export interface ManualHistoryRepositoryOptions {
  clock?: () => string;
  createId?: () => string;
}

/** Local user memories share the protected edit/delete UI, not the health corpus.
 * A model reads them through the memory lookup, never as historical health evidence. */
export const localConversationMemoryIdPrefix = 'conversation-local-memory:';
// Automatic notes are indexed as memories, not as historical health evidence.
export const autoLocalConversationMemoryIdPrefix = localConversationMemoryIdPrefix + 'auto:';
export function isAutoLocalConversationMemoryId(id: string): boolean {
  return id.startsWith(autoLocalConversationMemoryIdPrefix);
}
export function isLocalConversationMemoryId(id: string): boolean {
  return id.startsWith(localConversationMemoryIdPrefix);
}

function newManualHistoryId(): string {
  return 'manual-history-' + Date.now() + '-' + Math.random().toString(36).slice(2);
}

export function createManualHistoryRepository(
  database: SqlDatabase,
  options: ManualHistoryRepositoryOptions = {},
): ManualHistoryRepository {
  const clock = options.clock ?? (() => new Date().toISOString());
  const createId = options.createId ?? newManualHistoryId;

  async function list(
    query: ManualHistoryQuery = {},
    evidenceOnly = false,
  ): Promise<ManualHistoryEntry[]> {
    const parsed = ManualHistoryQuerySchema.parse(query);
    const { sql, parameters } = manualHistoryListSql(
      parsed,
      evidenceOnly ? localConversationMemoryIdPrefix : undefined,
    );
    const result = await database.execute(sql, parameters);
    return result.rows.map(decodeManualHistoryRow);
  }

  async function readHistory(transaction: SqlExecutor, id: string): Promise<ManualHistoryEntry[]> {
    let current = await readManualHistoryEntry(transaction, id);
    if (!current) return [];
    const ancestors = new Set<string>([current.id]);
    while (current.supersedesId) {
      if (ancestors.has(current.supersedesId)) {
        throw new Error('Manual history correction lineage is invalid.');
      }
      ancestors.add(current.supersedesId);
      const predecessor = await readManualHistoryEntry(transaction, current.supersedesId);
      if (!predecessor) throw new Error('Manual history correction lineage is invalid.');
      current = predecessor;
    }

    const versions: ManualHistoryEntry[] = [];
    const descendants = new Set<string>();
    while (true) {
      if (descendants.has(current.id)) {
        throw new Error('Manual history correction lineage is invalid.');
      }
      descendants.add(current.id);
      versions.push(current);
      const successor = await readSuccessor(transaction, current.id);
      if (!successor) break;
      current = successor;
    }
    return versions;
  }

  return {
    list,
    get: (id) => readManualHistoryEntry(database, id),
    async create(input) {
      const recordedAt = clock();
      const entry = createManualHistoryEntry({
        ...input,
        id: createId(),
        recordedAt,
        ingestedAt: recordedAt,
      });
      await database.transaction((transaction) => insertManualHistoryEntry(transaction, entry));
      return entry;
    },
    async correct(id, input, captureInserted, admitOriginal) {
      let corrected!: ManualHistoryEntry;
      await database.transaction(async (transaction) => {
        const previous = await readManualHistoryEntry(transaction, id);
        if (!previous) throw new Error('Manual history entry not found.');
        if (await readSuccessor(transaction, id)) {
          throw new Error('Only the current manual history entry can be corrected.');
        }
        const recordedAt = clock();
        corrected = correctManualHistoryEntry(previous, input, {
          id:
            (isAutoLocalConversationMemoryId(previous.id)
              ? autoLocalConversationMemoryIdPrefix
              : isLocalConversationMemoryId(previous.id)
                ? localConversationMemoryIdPrefix
                : '') + createId(),
          recordedAt,
          ingestedAt: recordedAt,
        });
        if (admitOriginal && !(await admitOriginal(transaction))) {
          throw new Error('The selected manual history entry changed.');
        }
        await insertManualHistoryEntry(transaction, corrected);
        await captureInserted?.(transaction, corrected.id);
      });
      return corrected;
    },
    async history(id, transaction) {
      let entries: ManualHistoryEntry[] = [];
      if (transaction) {
        entries = await readHistory(transaction, id);
      } else {
        await database.transaction(async (executor) => {
          entries = await readHistory(executor, id);
        });
      }
      if (entries.length === 0) throw new Error('Manual history entry not found.');
      return entries;
    },
    async delete(id, transaction, after) {
      const remove = async (executor: SqlExecutor): Promise<boolean> => {
        const entries = await readHistory(executor, id);
        if (entries.length === 0) return false;
        // Include every corrected version so deleted text cannot remain in the local evidence index.
        for (const entry of entries) {
          await executor.execute('DELETE FROM manual_history_entries WHERE id = ?', [entry.id]);
        }
        await after?.(entries.map((entry) => entry.id));
        return true;
      };
      if (transaction) return remove(transaction);
      let deleted = false;
      await database.transaction(async (executor) => {
        deleted = await remove(executor);
      });
      return deleted;
    },
    async listEvidence(query = {}) {
      const entries = await list({ ...query, includeSuperseded: false }, true);
      return entries.map(toManualHistoryEvidence);
    },
    listEvidenceLanes: (range, terms) =>
      readManualHistoryEvidenceLanes(database, localConversationMemoryIdPrefix, range, terms),
    async getEvidence(id, transaction) {
      if (isLocalConversationMemoryId(id)) return null;
      let evidence: ManualHistoryEvidence | null = null;
      const readCurrent = async (executor: SqlExecutor) => {
        const entry = await readManualHistoryEntry(executor, id);
        if (entry && !(await readSuccessor(executor, id))) {
          evidence = toManualHistoryEvidence(entry);
        }
      };
      // Callers saving dependent artifacts must validate inside their write transaction.
      if (transaction) await readCurrent(transaction);
      else await database.transaction(readCurrent);
      return evidence;
    },
  };
}
