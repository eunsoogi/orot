import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createManualHistoryRepository } from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import { memoryRecord } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';

test('retains a summary when its manual source is corrected and then deleted', async () => {
  await withMigratedDatabase(async connection => {
    await connection.database.execute('PRAGMA foreign_keys = OFF');
    const history = createManualHistoryRepository(connection.database);
    const entry = await history.create({
      kind: 'note',
      title: 'Synthetic history',
      details: 'Synthetic source details',
      effectiveDate: { status: 'unknown' },
    });
    const evidence = await history.getEvidence(entry.id);
    expect(evidence).not.toBeNull();
    const value = {
      id: 'synthetic-summary',
      createdAt: '2035-01-01T00:00:00Z',
      modelName: 'Synthetic model',
      inputLineage: 'complete' as const,
      modelId: 'synthetic-model',
      providerId: 'synthetic-provider',
      analysis: {
        presentation: 'symptom_summary' as const,
        hypotheses: [
          {
            title: 'Synthetic summary',
            summary: 'Synthetic source details',
            uncertainty: '',
            missingData: [],
            supportingEvidence: [reference],
            contraryEvidence: [],
          },
        ],
      },
      sources: [
        {
          reference,
          records: [
            {
              kind: 'manual_history' as const,
              id: entry.id,
              revision: fingerprint(evidence),
            },
          ],
        },
      ],
    };
    const store = createSymptomSummaryStorage(connection.database);
    await store.append(value);
    expect(await store.read(value.id)).toEqual(value);
    await history.correct(entry.id, {
      kind: 'note',
      title: 'Corrected synthetic history',
      details: 'Corrected synthetic details',
      effectiveDate: { status: 'unknown' },
    });
    await expect(
      store.append({ ...value, id: 'stale-summary' }),
    ).rejects.toThrow('A cited source changed before saving.');
    expect(await store.read('stale-summary')).toBeNull();
    await history.delete(entry.id);
    expect(await store.readWithStatus(value.id)).toEqual({
      summary: value,
      sourceChanged: true,
    });
  });
});

test('protects a memory created after summary storage is first opened', async () => {
  await withMigratedDatabase(async connection => {
    const store = createSymptomSummaryStorage(connection.database);
    await store.list();
    await connection.database.execute(
      'CREATE TABLE IF NOT EXISTS agent_memory_records (id TEXT PRIMARY KEY NOT NULL, record_json TEXT NOT NULL)',
    );
    const original = memoryRecord(1);
    const memory = {
      ...original,
      id: 'memory',
      vector: Array.from(original.vector),
    };
    await connection.database.execute(
      'INSERT INTO agent_memory_records (id, record_json) VALUES (?, ?)',
      ['memory', JSON.stringify(memory)],
    );
    const value = {
      id: 'memory-summary',
      createdAt: '2035-01-01T00:00:00Z',
      modelName: 'Synthetic',
      inputLineage: 'complete' as const,
      modelId: 'model',
      providerId: 'provider',
      analysis: {
        presentation: 'symptom_summary' as const,
        hypotheses: [
          {
            title: 'Synthetic',
            summary: 'Synthetic memory',
            uncertainty: '',
            missingData: [],
            supportingEvidence: [reference],
            contraryEvidence: [],
          },
        ],
      },
      sources: [
        {
          reference,
          records: [
            {
              kind: 'reviewed_memory' as const,
              id: 'memory',
              revision: fingerprint({ text: memory.text, meta: memory.meta }),
            },
          ],
        },
      ],
    };
    await store.append(value);
    await connection.database.execute(
      'DELETE FROM agent_memory_records WHERE id = ?',
      ['memory'],
    );
    const kept = { summary: value, sourceChanged: true };
    expect(await store.readWithStatus('memory-summary')).toEqual(kept);
    await connection.database.execute(
      'INSERT INTO agent_memory_records (id, record_json) VALUES (?, ?)',
      ['memory', JSON.stringify(memory)],
    );
    // The same memory saved again does not reopen the kept summary.
    expect(await store.readWithStatus('memory-summary')).toEqual(kept);
    await store.append({ ...value, id: 'memory-summary-recreated' });
    await connection.database.execute('DROP TRIGGER summary_memory_deleted');
    await connection.database.execute(
      'DELETE FROM agent_memory_records WHERE id = ?',
      ['memory'],
    );
    const reopened = createSymptomSummaryStorage(connection.database);
    // A deletion that no trigger saw closes the summary at the next start.
    expect(await reopened.readWithStatus('memory-summary-recreated')).toEqual({
      ...kept,
      summary: { ...value, id: 'memory-summary-recreated' },
    });
  });
});
