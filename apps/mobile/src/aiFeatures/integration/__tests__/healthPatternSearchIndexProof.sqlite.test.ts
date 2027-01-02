import '../../../../test-support/mocks/memoryDatabase';
import { chunkStructuredRecord } from '@orot/rag';
import { vectorReuseBackend } from '../../../agent/visitQuestions/testSupport/vectorReuseBackend';
import { createLocalE5RagService } from '../../../rag/localE5RagService';
import {
  independentReadMutation,
  settledRecordMutation,
} from '../../../storage/protectedReadEpoch';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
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
  return { sqlite, database };
}

test('building the search index changes no record', async () => {
  const f = await openPattern();
  try {
    const rag = createLocalE5RagService(f.database, vectorReuseBackend());
    const recordChanges = settledRecordMutation(f.database);
    const before = independentReadMutation(f.database);
    await rag.index(page, { signal });
    expect(await rag.search('heart rate', page, 5)).toHaveLength(5);
    expect(settledRecordMutation(f.database)).toBe(recordChanges);
    // Other readers still see every write of the connection.
    expect(independentReadMutation(f.database)).not.toBe(before);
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
