import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { readSelectedOverviewHeartRate } from './selectedOverviewHeartRate';

test('pooled selected BPM requires each distinct immutable stored sample', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    await ensureHealthContextGeneration(database);
    const store = createRecordRepository(database);
    const now = new Date(2035, 0, 21, 17);
    const signal = new AbortController().signal;
    const first = '00000000-0000-4000-8000-000000000001';
    const second = '00000000-0000-4000-8000-000000000002';
    async function put(
      id: string,
      sample: string,
      source: string,
      bpm: number,
    ) {
      const at = new Date(2035, 0, 21, 11).toISOString();
      await store.put('health_observation', {
        id,
        effectiveAt: at,
        ingestedAt: at,
        observationKind: 'measurement',
        concept: 'heart_rate',
        value: { kind: 'quantity', unit: 'count/min', amount: bpm },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: [sample],
          source: { system: 'healthkit', sourceIdentifier: source },
        },
      });
    }
    await put('healthkit:heartRate:' + first, first, 'watch', 60);
    await put('healthkit:heartRate:' + second, second, 'phone', 100);
    const shown = await readSelectedOverviewHeartRate(database, now, signal);
    expect(shown?.fact).toMatchObject({
      value: 80,
      statistic: 'overview_daily_mean',
    });
    expect(shown?.observations.map(({ record }) => record.id)).toEqual([
      'healthkit:heartRate:' + first,
      'healthkit:heartRate:' + second,
    ]);

    await put('another-local-row', first, 'copy', 60);
    await expect(
      readSelectedOverviewHeartRate(database, now, signal),
    ).rejects.toThrow('Disputed Overview BPM sample membership.');
  } finally {
    close();
  }
});
