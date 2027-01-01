import { createManualHistoryRepository } from '@orot/storage';
import { buildMemoryEvidence } from '../../aiFeatures/integration/memoryEvidence';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { launch, memoryRecord } from './deletedMemoryText';
import { installFingerprint, openDatabase, store } from './vectorStore';

export async function statementMemoryVectorFixture(path = ':memory:') {
  installFingerprint();
  const opened = await openDatabase(path);
  const db = opened.database;
  await launch(db);
  const repository = createManualHistoryRepository(db, {
    clock: () => '2026-10-01T02:00:00.000Z',
    createId: () => 'typed-note',
  });
  await repository.create({
    kind: 'note',
    title: 'Zaubernuss title',
    details: 'Zaubernuss details',
    effectiveDate: { status: 'unknown' },
  });
  await db.execute(
    'INSERT INTO agent_memory_records(id, record_json) VALUES (?, ?)',
    [
      'statement-memory',
      JSON.stringify(
        memoryRecord('statement-memory', 'copied from a typed note'),
      ),
    ],
  );
  const storage = new SqlCipherAgentMemoryStorage(db);
  const registry = new LocalEvidenceReferenceRegistry();
  const projected = await buildMemoryEvidence({
    records: await storage.listRecords(),
    storage,
    registry,
  });
  expect(projected.chunks).toHaveLength(1);
  const evidence = registry.localSearchChunk(projected.chunks[0]!);
  expect(evidence.metadata.sourceId).toBe('statement-memory');
  expect(evidence.metadata.recordType).toBe('evidence_span');
  return { ...opened, storage, evidence, ...store(db) };
}
