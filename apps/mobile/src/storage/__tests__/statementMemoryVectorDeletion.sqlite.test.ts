import '../../../test-support/mocks/unlockedDevice';
import { createManualHistoryRepository } from '@orot/storage';
import { withDatabasePath } from '../../../test-support/withMigratedDatabase';
import { buildManualHistoryEvidence } from '../../aiFeatures/integration/manualHistoryEvidence';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import {
  deleteMemory,
  launch,
  markOnly,
} from '../testSupport/deletedMemoryText';
import {
  chunk,
  document,
  model,
  openDatabase,
  store,
} from '../testSupport/vectorStore';

import { guardedNativeDatabase } from '../protectedReadEpoch';
import { statementMemoryVectorFixture } from '../testSupport/statementMemoryVector';

test('deletion retires the actual cached vector alongside statement memory while preserving a peer', async () => {
  const f = await statementMemoryVectorFixture();
  try {
    const peer = chunk('independent-peer');
    await f.vectors.addDocuments([document(f.evidence), document(peer)]);
    expect(await deleteMemory(f.database, 'statement-memory')).toBe(true);
    expect(await f.storage.listRecords()).toEqual([]);
    const rows = await f.database.execute(
      'SELECT chunk_id FROM rag_embeddings ORDER BY chunk_id',
    );
    expect(rows.rows).toEqual([{ chunk_id: peer.id }]);
  } finally {
    await f.close();
  }
});

test('a late write of the exact old statement memory is rejected by the common index', async () => {
  const f = await statementMemoryVectorFixture();
  try {
    expect(await deleteMemory(f.database, 'statement-memory')).toBe(true);
    expect(await f.storage.listRecords()).toEqual([]);
    await expect(
      f.vectors.addVectors([[1, 0]], [document(f.evidence)]),
    ).rejects.toThrow('Removed evidence');
  } finally {
    await f.close();
  }
});

test('a real deletion during the pending embedding step retires the delayed write', async () => {
  const f = await statementMemoryVectorFixture();
  try {
    f.embeddings.embedDocuments.mockImplementationOnce(async () => {
      expect(await deleteMemory(f.database, 'statement-memory')).toBe(true);
      return [[1, 0]];
    });
    await expect(
      f.vectors.addDocuments([document(f.evidence)]),
    ).rejects.toThrow('Removed evidence');
  } finally {
    await f.close();
  }
});

test('raw lookup refuses a stale retained statement candidate after deletion', async () => {
  const f = await statementMemoryVectorFixture();
  try {
    await f.vectors.addDocuments([document(f.evidence)]);
    expect(await deleteMemory(f.database, 'statement-memory')).toBe(true);
    expect(await f.storage.listRecords()).toEqual([]);
    expect(
      await f.vectors.similaritySearchVectorWithScore([1, 0], 1, {
        candidates: [f.evidence],
      }),
    ).toEqual([]);
  } finally {
    await f.close();
  }
});

test('an independent source with the same raw identifier stays readable and indexed', async () => {
  const f = await statementMemoryVectorFixture();
  try {
    const peer = chunk('typed-peer', 'statement-memory');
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
    await f.vectors.addDocuments([document(peer)]);
    expect(await deleteMemory(f.database, 'statement-memory')).toBe(true);
    await expect(f.vectors.addDocuments([document(peer)])).resolves.toEqual([
      peer.id,
    ]);
    expect(
      await f.vectors.similaritySearchVectorWithScore([1, 0], 1, {
        candidates: [peer],
      }),
    ).toHaveLength(1);
  } finally {
    await f.close();
  }
});

test('deletion removes the exact memory cache across model revisions, not its tied original note', async () => {
  const f = await statementMemoryVectorFixture();
  try {
    const repository = createManualHistoryRepository(f.database);
    const original = await repository.getEvidence('typed-note');
    expect(original).not.toBeNull();
    const registry = new LocalEvidenceReferenceRegistry();
    const linked = buildManualHistoryEvidence({
      candidates: [original!],
      repository,
      registry,
    });
    const tied = registry.localSearchChunk(linked.chunks[0]!);
    const second = store(f.database, {
      ...model,
      revision: 'revision-2',
    }).vectors;
    expect(tied.id).not.toBe(f.evidence.id);
    await f.vectors.addDocuments([document(f.evidence), document(tied)]);
    await second.addDocuments([document(f.evidence), document(tied)]);
    expect(await deleteMemory(f.database, 'statement-memory')).toBe(true);
    expect(await repository.getEvidence('typed-note')).toEqual(original);
    expect(await f.storage.listRecords()).toEqual([]);
    const ids = (
      await f.database.execute(
        'SELECT chunk_id, model_revision FROM rag_embeddings ORDER BY chunk_id, model_revision',
      )
    ).rows;
    const sourceIds = (
      await f.database.execute(
        'SELECT DISTINCT chunk_id FROM rag_embedding_sources ORDER BY chunk_id',
      )
    ).rows;
    const revisionIds = (
      await f.database.execute(
        'SELECT chunk_id, model_revision FROM rag_vector_document_revisions ORDER BY chunk_id, model_revision',
      )
    ).rows;
    const preserved = [
      { chunk_id: tied.id, model_revision: 'revision-1' },
      { chunk_id: tied.id, model_revision: 'revision-2' },
    ];
    expect({ ids, sourceIds, revisionIds }).toEqual({
      ids: preserved,
      sourceIds: [{ chunk_id: tied.id }],
      revisionIds: preserved,
    });
  } finally {
    await f.close();
  }
});

test('reopening cleans old canonical caches even when the deleted memory row is gone', () =>
  withDatabasePath(true, async path => {
    const f = await statementMemoryVectorFixture(path);
    const peer = chunk('independent-peer');
    try {
      await f.vectors.addDocuments([document(f.evidence), document(peer)]);
      await markOnly(f.database, 'statement-memory');
      await f.database.execute(
        "DELETE FROM agent_memory_records WHERE id='statement-memory'",
      );
      expect(
        (await f.database.execute('SELECT chunk_id FROM rag_embeddings')).rows,
      ).toHaveLength(2);
    } finally {
      await f.close();
    }
    const reopened = await openDatabase(path);
    try {
      await launch(guardedNativeDatabase(reopened.database));
      expect(
        (await reopened.database.execute('SELECT chunk_id FROM rag_embeddings'))
          .rows,
      ).toEqual([{ chunk_id: peer.id }]);
      expect(
        (
          await reopened.database.execute(
            'SELECT chunk_id FROM rag_embedding_sources',
          )
        ).rows,
      ).toEqual([{ chunk_id: peer.id }]);
      expect(
        (
          await reopened.database.execute(
            'SELECT chunk_id FROM rag_vector_document_revisions',
          )
        ).rows,
      ).toEqual([{ chunk_id: peer.id }]);
      await expect(
        store(reopened.database).vectors.addVectors(
          [[1, 0]],
          [document(f.evidence)],
        ),
      ).rejects.toThrow('Removed evidence');
    } finally {
      await reopened.close();
    }
  }));

test('a failure to clear the revision rolls back the exact memory marker and cache', async () => {
  const f = await statementMemoryVectorFixture();
  try {
    await f.vectors.addDocuments([document(f.evidence)]);
    await f.database.execute(
      "CREATE TRIGGER synthetic_vector_cleanup_failure BEFORE DELETE ON rag_vector_document_revisions BEGIN SELECT RAISE(ABORT,'synthetic revision cleanup failure'); END",
    );
    await expect(deleteMemory(f.database, 'statement-memory')).rejects.toThrow(
      'synthetic revision cleanup failure',
    );
    expect(await f.storage.listRecords()).toHaveLength(1);
    expect(
      (
        await f.database.execute(
          "SELECT source_id FROM typed_deletion_markers WHERE marker_table='saved_agent_memory'",
        )
      ).rows,
    ).toEqual([]);
    expect(
      (
        await f.database.execute(
          'SELECT chunk_id FROM rag_embedding_removed_chunks',
        )
      ).rows,
    ).toEqual([]);
    expect(
      await f.vectors.similaritySearchVectorWithScore([1, 0], 1, {
        candidates: [f.evidence],
      }),
    ).toHaveLength(1);
  } finally {
    await f.close();
  }
});
