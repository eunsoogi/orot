import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/localE5Backend';
import {
  legacyE5Model,
  unrelatedEmbeddingModel,
  legacyEmbeddingVector,
} from '../../../test-support/localEmbeddingModelFixture';
import { LOCAL_EMBEDDING_IDENTITY } from '@orot/rag';
import type { SqlDatabase, SqlTransaction } from '@orot/storage';
import { localE5NativeBackend } from '../localE5NativeBackend';
import { createLocalE5RagService } from '../localE5RagService';
import { SqlCipherRagEmbeddingStorage } from '../../storage/ragEmbeddingStorage';
import {
  prepareVectorRevisions,
  saveVectorRevision,
} from '../../storage/ragVectorStoreRevision';
import {
  chunk,
  installFingerprint,
  openDatabase,
} from '../../storage/testSupport/vectorStore';

describe('local embedding model migration', () => {
  let database: SqlDatabase;
  let close = () => {};
  const page = [chunk('a', 'source-a'), chunk('b', 'source-b')];
  beforeEach(async () => {
    jest.clearAllMocks();
    installFingerprint();
    const opened = await openDatabase();
    database = opened.database;
    close = opened.close;
    jest
      .mocked(localE5NativeBackend.prepare)
      .mockImplementation(async (_id, progress) => progress(1, 1));
    jest
      .mocked(localE5NativeBackend.embedBatch)
      .mockImplementation(async texts =>
        texts.map(() =>
          Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0)),
        ),
      );
  });
  afterEach(() => {
    jest.restoreAllMocks();
    close();
  });
  it('retires the legacy E5 index after committing a replacement vector', async () => {
    const oldModel = legacyE5Model;
    const storage = new SqlCipherRagEmbeddingStorage(database);
    const oldVector = legacyEmbeddingVector;
    await storage.upsertBatch(oldModel, [
      {
        chunkId: page[0].id,
        vector: oldVector,
        sourceRecordIds: ['source-a'],
      },
    ]);
    const unrelated = unrelatedEmbeddingModel;
    await storage.upsertBatch(oldModel, [
      { chunkId: page[1].id, vector: oldVector, sourceRecordIds: ['source-b'] },
    ]);
    await storage.upsertBatch(unrelated, [
      { chunkId: page[1].id, vector: oldVector, sourceRecordIds: ['source-b'] },
    ]);
    await prepareVectorRevisions(database);
    await saveVectorRevision(database, oldModel, page[0].id, 'a'.repeat(64));
    await saveVectorRevision(database, unrelated, page[1].id, 'b'.repeat(64));
    const rag = createLocalE5RagService(database);
    expect(await storage.listForModel(LOCAL_EMBEDDING_IDENTITY)).toEqual([]);
    expect(await rag.search('no-lexical-match', [page[0]])).toEqual([]);
    const failingMigration: SqlDatabase = {
      execute: (sql, values) => database.execute(sql, values),
      transaction: operation =>
        database.transaction(transaction =>
          operation({
            ...transaction,
            async execute(sql, values) {
              const result = await transaction.execute(sql, values);
              if (
                sql.startsWith('DELETE FROM rag_embedding_models') &&
                values?.[0] === oldModel.id
              )
                throw Error('synthetic migration failure');
              return result;
            },
          } as SqlTransaction),
        ),
    };
    await expect(
      createLocalE5RagService(failingMigration).index([page[0]]),
    ).rejects.toThrow('synthetic migration failure');
    expect(await storage.listForModel(oldModel)).toHaveLength(2);
    expect(
      (
        await database.execute(
          'SELECT model_id FROM rag_vector_document_revisions WHERE model_id = ?',
          [oldModel.id],
        )
      ).rows,
    ).toEqual([{ model_id: oldModel.id }]);
    expect(await storage.listForModel(LOCAL_EMBEDDING_IDENTITY)).toEqual([]);
    await rag.index([page[0]], { reuseVerifiedVectors: true });
    expect(localE5NativeBackend.embedBatch).toHaveBeenCalledWith(
      expect.anything(),
      'document',
      expect.anything(),
    );
    expect(
      (
        await database.execute(
          'SELECT chunk_id FROM rag_embeddings WHERE model_id = ?',
          [oldModel.id],
        )
      ).rows,
    ).toEqual([]);
    expect(
      (
        await database.execute(
          'SELECT model_id FROM rag_vector_document_revisions WHERE model_id = ?',
          [oldModel.id],
        )
      ).rows,
    ).toEqual([]);
    expect(
      (
        await database.execute(
          'SELECT model_id FROM rag_vector_document_revisions WHERE model_id = ?',
          [unrelated.id],
        )
      ).rows,
    ).toEqual([{ model_id: unrelated.id }]);
    expect(await storage.listForModel(unrelated)).toEqual([
      { chunkId: page[1].id, vector: oldVector },
    ]);
    expect(
      (
        await database.execute(
          'SELECT model_id FROM rag_embedding_models WHERE model_id = ?',
          [oldModel.id],
        )
      ).rows,
    ).toEqual([]);
    expect(
      (
        await database.execute('SELECT id FROM source_records WHERE id = ?', [
          'source-a',
        ])
      ).rows,
    ).toEqual([{ id: 'source-a' }]);
    expect(await storage.listForModel(LOCAL_EMBEDDING_IDENTITY)).toEqual([
      {
        chunkId: page[0].id,
        vector: Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0)),
      },
    ]);
    expect((await rag.search('no-lexical-match', [page[0]]))[0]).toMatchObject({
      chunk: page[0],
      lexicalRank: null,
      vectorRank: 1,
    });
    await rag.index([page[1]], { reuseVerifiedVectors: true });
    expect(
      (await storage.listForModel(LOCAL_EMBEDDING_IDENTITY)).map(
        entry => entry.chunkId,
      ),
    ).toEqual(['a', 'b']);
  });
});
