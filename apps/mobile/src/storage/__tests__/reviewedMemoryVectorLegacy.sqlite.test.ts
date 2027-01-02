import { statementMemoryVectorFixture } from '../testSupport/statementMemoryVector';
import { chunk, document, model } from '../testSupport/vectorStore';
import {
  deleteMemory,
  markOnly,
  memoryRecord,
} from '../testSupport/deletedMemoryText';
import { createManualHistoryRepository } from '@orot/storage';
import { buildMemoryEvidence } from '../../aiFeatures/integration/memoryEvidence';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { manualHistoryMemory } from '../../memory/userStatementMemory';
import { SqlCipherRagEmbeddingStorage } from '../ragEmbeddingStorage';
import { findVerifiedRagVectorIds } from '../ragVerifiedVectorReuse';

test('the original typed marker rejects index reads and writes even before legacy retirement succeeds', async () => {
  const f = await statementMemoryVectorFixture();
  try {
    await f.vectors.addDocuments([document(f.evidence)]);
    await markOnly(f.database, 'statement-memory');
    // Simulate the previous build or a failed cleanup: the physical vector
    // and its fingerprint still exist, so cache absence cannot prove refusal.
    expect(
      (await f.database.execute('SELECT chunk_id FROM rag_embeddings')).rows,
    ).toEqual([{ chunk_id: f.evidence.id }]);
    expect(
      await f.vectors.similaritySearchVectorWithScore([1, 0], 1, {
        candidates: [f.evidence],
      }),
    ).toEqual([]);
    expect(
      await findVerifiedRagVectorIds(f.database, model, [f.evidence]),
    ).toEqual(new Set());
    await expect(
      f.vectors.addVectors([[1, 0]], [document(f.evidence)]),
    ).rejects.toThrow('Removed evidence');
    // An untyped legacy write cannot turn the exact deleted identity into
    // a source of an unknown chunk; no independent typed row is fenced.
    await expect(
      new SqlCipherRagEmbeddingStorage(f.database).upsertBatch(model, [
        {
          chunkId: 'ambiguous-legacy-memory',
          vector: [1, 0],
          sourceRecordIds: ['statement-memory'],
        },
      ]),
    ).rejects.toThrow('Removed evidence');
  } finally {
    await f.close();
  }
});

test('an ambiguous legacy cache cannot be reused until exact candidate provenance is available', async () => {
  const f = await statementMemoryVectorFixture();
  try {
    const independent = chunk('legacy-peer', 'statement-memory');
    await f.database.execute(
      'INSERT INTO source_records (id, effective_at, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
      [
        'statement-memory',
        '2026-10-01',
        '2026-10-01',
        '2026-10-01',
        '{"id":"statement-memory"}',
      ],
    );
    await f.vectors.addDocuments([document(f.evidence)]);
    // An old untyped row with no exact revision fingerprint is not proved
    // to belong to either the memory or the independent source.
    await f.database.execute(
      'INSERT INTO rag_embeddings SELECT ?, model_id, model_revision, dimension, vector_blob FROM rag_embeddings WHERE chunk_id=?',
      [independent.id, f.evidence.id],
    );
    await f.database.execute(
      'INSERT INTO rag_embedding_sources VALUES (?, ?)',
      [independent.id, 'statement-memory'],
    );
    await markOnly(f.database, 'statement-memory');
    expect(
      await f.vectors.similaritySearchVectorWithScore([1, 0], 1, {
        candidates: [f.evidence, independent],
      }),
    ).toEqual([]);
    expect(
      await findVerifiedRagVectorIds(f.database, model, [independent]),
    ).toEqual(new Set());
    // A current, independently typed source remains valid. Its exact
    // candidate fingerprint repairs the old cache without inferring deletion.
    await expect(
      f.vectors.addDocuments([document(independent)]),
    ).resolves.toEqual([independent.id]);
    expect(
      await f.vectors.similaritySearchVectorWithScore([1, 0], 1, {
        candidates: [independent],
      }),
    ).toHaveLength(1);
  } finally {
    await f.close();
  }
});

test('a different live canonical memory with a typed note named like the deleted memory remains usable', async () => {
  const f = await statementMemoryVectorFixture();
  try {
    const repository = createManualHistoryRepository(f.database, {
      clock: () => '2026-10-01T02:00:00.000Z',
      createId: () => 'statement-memory',
    });
    const note = await repository.create({
      kind: 'note',
      title: 'Independent note',
      details: 'Independent detail',
      effectiveDate: { status: 'unknown' },
    });
    const input = manualHistoryMemory(note);
    const other = memoryRecord('live-memory', 'copied from a typed note');
    await f.database.execute(
      'INSERT INTO agent_memory_records(id, record_json) VALUES (?, ?)',
      [
        other.id,
        JSON.stringify({
          ...other,
          text: input.text,
          meta: {
            ...other.meta,
            memoryKey: input.memoryKey,
            provenance: input.provenance,
          },
        }),
      ],
    );
    const registry = new LocalEvidenceReferenceRegistry();
    const projected = await buildMemoryEvidence({
      records: await f.storage.listRecords(),
      storage: f.storage,
      registry,
    });
    expect(projected.chunks).toHaveLength(2);
    const live = projected.chunks
      .map(c => registry.localSearchChunk(c))
      .find(c => c.metadata.evidenceId === other.id)!;
    expect(live.metadata.sourceRecordIds).toEqual(['statement-memory']);
    await f.vectors.addDocuments([document(f.evidence), document(live)]);
    expect(await deleteMemory(f.database, 'statement-memory')).toBe(true);
    expect((await f.storage.listRecords()).map(r => r.id)).toEqual([other.id]);
    expect(
      await f.vectors.similaritySearchVectorWithScore([1, 0], 2, {
        candidates: [f.evidence, live],
      }),
    ).toHaveLength(1);
    await expect(
      f.vectors.addVectors([[1, 0]], [document(live)]),
    ).resolves.toEqual([live.id]);
    expect(await findVerifiedRagVectorIds(f.database, model, [live])).toEqual(
      new Set([live.id]),
    );
    // The same live canonical ID does not establish what an untyped or
    // Memory-typed historical alias means. Retained candidates stay fenced.
    for (const references of [
      [],
      [{ id: 'statement-memory', kind: 'reviewed_memory' }],
      [
        { id: 'statement-memory', kind: 'manual_history' },
        { id: 'statement-memory', kind: 'reviewed_memory' },
      ],
    ]) {
      await f.database.execute(
        "UPDATE agent_memory_records SET record_json=json_set(record_json,'$.meta.provenance.sourceReferences',json(?)) WHERE id=?",
        [JSON.stringify(references), other.id],
      );
      await expect(
        f.vectors.addVectors([[1, 0]], [document(live)]),
      ).rejects.toThrow('Removed evidence');
    }
  } finally {
    await f.close();
  }
});
