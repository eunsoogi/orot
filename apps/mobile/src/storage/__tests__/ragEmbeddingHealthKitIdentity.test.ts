import {
  searchFixtureEvidence,
  type FixtureEmbeddings,
} from '../../../../../packages/rag/__tests__/standardRetrievalFixtures';
import { LOCAL_EMBEDDING_IDENTITY, chunkStructuredRecord } from '@orot/rag';
import type { LocalFullTextSearchStore } from '@orot/rag';
import { openEncryptedStorage } from '@orot/storage';
import {
  createDatabase,
  join,
  mkdtempSync,
  options,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import {
  sample,
  storedSample,
} from '../../healthkit/sleep/testSupport/sleepImporterFixtures';
import { SqlCipherRagEmbeddingStorage } from '../ragEmbeddingStorage';

function queryProvider(): FixtureEmbeddings {
  return {
    modelIdentity: LOCAL_EMBEDDING_IDENTITY,
    embedDocuments: jest.fn(async () => []),
    embedQuery: jest.fn(async () =>
      new Array(LOCAL_EMBEDDING_IDENTITY.dimension).fill(0),
    ),
  };
}

describe('HealthKit structured-record retrieval identity', () => {
  it('searches a live sample and excludes its retained chunk after deletion and reopen', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-rag-healthkit-id-'));
    const databasePath = join(directory, 'local.sqlite');
    let database = createDatabase(databasePath);

    try {
      let repository = await openEncryptedStorage(options(database));
      const record = storedSample(sample('review-live-healthkit-sample'));
      await repository.put('health_observation', record);
      // The provenance uses HealthKit's sample ID; SQL stores a namespaced record ID.
      expect(record.id).toBe('healthkit-sleep:review-live-healthkit-sample');
      expect(record.provenance.sourceRecordIds).toEqual([
        'review-live-healthkit-sample',
      ]);
      const chunk = chunkStructuredRecord('health_observation', record);
      const vectorStore = new SqlCipherRagEmbeddingStorage(database);
      await vectorStore.prepare();
      const textStore: LocalFullTextSearchStore = {
        search: jest.fn(async () => [{ chunkId: chunk.id }]),
      };
      const provider = queryProvider();

      await expect(
        searchFixtureEvidence(
          '합성 수면 기록',
          [chunk],
          provider,
          vectorStore,
          textStore,
        ),
      ).resolves.toMatchObject([{ chunk: { id: chunk.id } }]);
      expect(textStore.search).toHaveBeenCalledTimes(1);

      await repository.delete('health_observation', record.id);
      await database.transaction(transaction =>
        vectorStore.clear(
          [record.id, ...record.provenance.sourceRecordIds],
          transaction,
        ),
      );
      await database.closeAsync?.();

      database = createDatabase(databasePath);
      repository = await openEncryptedStorage(options(database));
      const reopenedVectorStore = new SqlCipherRagEmbeddingStorage(database);
      await reopenedVectorStore.prepare();
      const reopenedTextStore: LocalFullTextSearchStore = {
        search: jest.fn(async () => [{ chunkId: chunk.id }]),
      };

      await expect(
        searchFixtureEvidence(
          '합성 수면 기록',
          [chunk],
          queryProvider(),
          reopenedVectorStore,
          reopenedTextStore,
        ),
      ).resolves.toEqual([]);
      expect(reopenedTextStore.search).not.toHaveBeenCalled();
    } finally {
      await database.closeAsync?.();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
