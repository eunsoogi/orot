import { STORAGE_TABLES, runMigrations, type SqlDatabase } from '@orot/storage';
import { dailyReportProviderFacts } from '../../aiFeatures/integration/dailyReportProjection';
import {
  acquireProtectedReadEpoch,
  guardedNativeDatabase,
} from '../../storage/protectedReadEpoch';
import { createLocalEvidenceData } from '../localEvidenceData';
import { createHealthEvidenceTestDatabase } from '../testSupport/localEvidenceTestSupport';

async function databases() {
  const connection = createHealthEvidenceTestDatabase();
  await runMigrations(connection.database);
  const at = '2026-11-17T00:00:00.000Z';
  for (const [table, id] of [
    ['symptom_entries', '증상-synthetic🔹'],
    ['health_observations', 'observation-synthetic'],
    ['health_observations', 'unrelated-synthetic'],
  ]) {
    await connection.database.execute(
      `INSERT INTO ${table} (id, effective_at, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)`,
      [id, at, at, at, '{}'],
    );
  }
  const execute = jest.fn(connection.database.execute);
  const native: SqlDatabase = { ...connection.database, execute };
  const guarded = guardedNativeDatabase(native);
  return {
    connection,
    guarded,
    execute,
    data: createLocalEvidenceData(guarded),
  };
}

test('Daily Report projection redacts across tables in bounded bridge batches without retiring an existing read', async () => {
  const d = await databases();
  try {
    const note = await d.data.manualHistory.create({
      kind: 'note',
      title: 'Synthetic note',
      details: 'Synthetic text.',
      effectiveDate: { status: 'unknown' },
    });
    // Capture after setup: note creation is a real write.
    const current = acquireProtectedReadEpoch(d.guarded);
    try {
      d.execute.mockClear();
      const values = await dailyReportProviderFacts(
        d.data,
        [],
        [
          {
            modelText: `Mention 증상-synthetic🔹, observation-synthetic and ${note.id}.`,
          },
        ],
        new AbortController().signal,
      );
      expect(values[0]?.text).toMatch(
        /^Mention local-id-\d+, local-id-\d+ and local-id-\d+\.$/u,
      );
      expect(new Set(values[0]?.text.match(/local-id-\d+/gu)).size).toBe(3);
      expect(current?.current()).toBe(true);
      expect(d.execute).toHaveBeenCalledTimes(
        Math.ceil((Object.keys(STORAGE_TABLES).length + 1) / 4),
      );
      expect(d.execute.mock.calls.every(([sql]) => /^SELECT\b/.test(sql))).toBe(
        true,
      );
      await d.guarded.execute('DELETE FROM health_observations WHERE id = ?', [
        'observation-synthetic',
      ]);
      expect(current?.current()).toBe(false);
    } finally {
      current?.dispose();
    }
  } finally {
    d.connection.close();
  }
});

test('an abort while a native batch is held authorizes no provider facts or later batch', async () => {
  const d = await databases();
  const controller = new AbortController();
  let release!: () => void;
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  d.execute.mockImplementationOnce(async (...params) => {
    await held;
    return d.connection.database.execute(...params);
  });
  try {
    const result = dailyReportProviderFacts(
      d.data,
      [],
      [{ modelText: 'observation-synthetic' }],
      controller.signal,
    );
    expect(d.execute).toHaveBeenCalledTimes(1);
    controller.abort();
    release();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(d.execute).toHaveBeenCalledTimes(1);
  } finally {
    release();
    d.connection.close();
  }
});
