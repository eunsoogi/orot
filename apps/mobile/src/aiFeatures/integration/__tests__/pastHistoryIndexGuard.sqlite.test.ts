import '../../../../test-support/mocks/localE5Backend';
import '../../../../test-support/mocks/ownedRepositories';
import { localConversationMemoryIdPrefix } from '@orot/storage';
import { openLocalManualHistoryRepository } from '../../../manualHistory/localRepository';
import { SqlCipherRagEmbeddingStorage } from '../../../storage/ragEmbeddingStorage';
import { loadFeatureEvidenceSnapshot } from '../featureEvidenceSnapshot';
import { toolsFor } from '../featureServiceExecution';
import {
  everything,
  expectWords,
  lookUp,
  pastHistoryQuery as query,
} from '../testSupport/pastHistoryLookup';
import {
  pastHistorySearchFixture,
  pastHistoryWords as words,
} from '../testSupport/pastHistorySearchFixture';

const signal = new AbortController().signal;
let store: Awaited<ReturnType<typeof pastHistorySearchFixture>>;
beforeEach(async () => {
  store = await pastHistorySearchFixture();
});
afterEach(() => store.close());

const storedVectors = async (id: string) =>
  (
    await store.database.execute(
      'SELECT chunk_id FROM rag_embedding_sources WHERE source_record_id = ?',
      [id],
    )
  ).rows;

test.each([
  [
    'by the person',
    async (id: string) => {
      expect(await storedVectors(id)).toHaveLength(1);
      const deleted = await (
        await openLocalManualHistoryRepository()
      ).delete(id);
      expect(await storedVectors(id)).toEqual([]);
      return deleted;
    },
  ],
  // Without the fence that the screen writes, only the missing row tells.
  [
    'with only its row',
    async (id: string) => store.records.manualHistory.delete(id),
  ],
])(
  'an entry deleted %s is neither returned nor indexed again',
  async (_way, remove) => {
    const ids = await store.saveHistory();
    const { data, registry } = await store.openTurn();
    const { chunks } = await loadFeatureEvidenceSnapshot(
      data,
      registry,
      signal,
      query,
    );
    const typed = chunks.filter(chunk => chunk.text.includes(words.typed));
    expect(typed).toHaveLength(1);
    await data.rag.index(typed);
    expect(await data.rag.search(query, typed)).toHaveLength(1);

    expect(await remove(ids.typed)).toBe(true);

    await expect(data.rag.index(typed)).rejects.toThrow(
      'Removed evidence cannot be indexed again.',
    );
    expect(await data.rag.search(query, typed)).toEqual([]);
    const later = await store.openTurn();
    const found = await lookUp(toolsFor(undefined, later.data, later.registry));
    expectWords(found.text, { ...everything, typed: false });
  },
);

test('a note kept only on this device is still no health evidence for the index', async () => {
  const id = localConversationMemoryIdPrefix + 'synthetic';
  await store.saveHistory();
  await store.database.execute(
    'INSERT INTO manual_history_entries SELECT ?, entry_kind, effective_date, date_known, recorded_at, ingested_at, supersedes_id, payload_json FROM manual_history_entries LIMIT 1',
    [id],
  );
  const index = new SqlCipherRagEmbeddingStorage(store.database);
  expect(await index.findRemovedEvidence([], [], [], [id])).toEqual({
    sourceRecordIds: [id],
    chunkIds: [],
  });
});
