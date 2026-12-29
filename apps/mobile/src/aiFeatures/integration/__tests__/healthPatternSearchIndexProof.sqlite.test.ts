import '../../../../test-support/mocks/memoryDatabase';
import { chunkStructuredRecord } from '@orot/rag';
import { vectorReuseBackend } from '../../../agent/visitQuestions/testSupport/vectorReuseBackend';
import { createLocalE5RagService } from '../../../rag/localE5RagService';
import { independentReadMutation } from '../../../storage/protectedReadEpoch';
import { SqlCipherRagEmbeddingStorage } from '../../../storage/ragEmbeddingStorage';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import { readProtectedPatternSnapshot } from '../protectedPatternReadSnapshot';
import { writesOnlySearchIndex } from '../../../storage/searchIndexStatement';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { openSelectedPatternDatabase } from '../testSupport/selectedPatternDatabase';

jest.mock('../../../rag/localE5NativeBackend', () => ({
  localE5NativeBackend: {},
}));

const signal = new AbortController().signal;
const records = Array.from({ length: 6 }, (_, i) => ({
  ...reportObservation,
  id: `synthetic-selected-${i}`,
}));
const page = records.map(record =>
  chunkStructuredRecord('health_observation', record),
);

async function openPattern() {
  installFingerprint();
  const { sqlite, repository } = await openSelectedPatternDatabase();
  const { database } = sqlite;
  for (const record of records)
    await repository.put('health_observation', record);
  const snapshot = await readProtectedPatternSnapshot(
    database,
    { isCurrent: () => true, protectedDataAvailable: async () => true },
    { signal, isCurrent: () => true },
    async () => 'selected records',
  );
  if (snapshot.status !== 'ready') throw new Error('Expected a snapshot.');
  return { sqlite, database, repository, snapshot };
}

/** The model of a Health Pattern may search the records it is comparing. The
 * first search embeds them and every search builds a temporary query table. */
test('the search index a pattern read builds does not end its record proof', async () => {
  const f = await openPattern();
  try {
    const rag = createLocalE5RagService(f.database, vectorReuseBackend());
    const before = independentReadMutation(f.database);
    await rag.index(page, { signal });
    expect(await f.snapshot.reproveScope(signal)).toBe(true);
    expect(await rag.search('heart rate', page, 5)).toHaveLength(5);
    expect(await f.snapshot.reproveScope(signal)).toBe(true);
    // Other readers still see every write of the connection.
    expect(independentReadMutation(f.database)).not.toBe(before);

    await f.repository.put('health_observation', {
      ...reportObservation,
      id: 'synthetic-later-change',
    });
    expect(await f.snapshot.reproveScope(signal)).toBe(false);
  } finally {
    f.sqlite.close();
  }
});

test('removing indexed evidence still ends the record proof', async () => {
  const f = await openPattern();
  try {
    const rag = createLocalE5RagService(f.database, vectorReuseBackend());
    await rag.index(page, { signal });
    expect(await f.snapshot.reproveScope(signal)).toBe(true);
    await new SqlCipherRagEmbeddingStorage(f.database).deleteEvidence(
      [],
      [page[0]!.id],
    );
    expect(await f.snapshot.reproveScope(signal)).toBe(false);
  } finally {
    f.sqlite.close();
  }
});

test.each([
  'INSERT INTO rag_embeddings (chunk_id) VALUES (?); DELETE FROM records',
  'DELETE FROM records WHERE id IN (SELECT chunk_id FROM rag_embeddings)',
  'INSERT OR IGNORE INTO rag_embedding_removed_chunks (chunk_id) VALUES (?)',
  'INSERT INTO records (id) SELECT chunk_id FROM rag_embeddings ',
])('counts as a record change: %s', sql => {
  expect(writesOnlySearchIndex(sql)).toBe(false);
});
