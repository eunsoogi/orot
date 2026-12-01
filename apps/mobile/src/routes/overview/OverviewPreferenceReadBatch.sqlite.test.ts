import {
  createRecordRepository,
  runMigrations,
  type SqlExecutor,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import {
  loadOverviewMetricSelectionProof,
  loadStoredOverviewWidgetSelection,
  saveOverviewMetricSelection,
  saveOverviewWidgetSelection,
} from './metricSelection';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';

const now = new Date('2035-01-13T12:00:00.000Z');
const updatedAt = () => now.toISOString();

test.each([
  'defaults',
  'ordered',
  'legacy update',
  'invalid widget JSON',
  'invalid metric JSON',
] as const)('one exact snapshot preference read preserves %s', async mode => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    await ensureHealthContextGeneration(database);
    const repository = createRecordRepository(database);
    if (mode !== 'defaults')
      await saveOverviewWidgetSelection(
        repository,
        ['possibilities', 'sleep', 'heartRate'],
        updatedAt,
      );
    if (mode === 'legacy update')
      await saveOverviewMetricSelection(
        repository,
        ['steps', 'sleep'],
        updatedAt,
      );
    if (mode.startsWith('invalid '))
      await repository.transaction(writer =>
        writer.putSyncCheckpoint({
          key:
            mode === 'invalid widget JSON'
              ? 'home:widget-selection:v1'
              : 'home:metric-selection:v1',
          value: '{"invalid":',
          updatedAt: updatedAt(),
        }),
      );
    await repository.transaction(writer =>
      writer.putSyncCheckpoint({
        key: 'unrelated:do-not-read',
        value: 'synthetic',
        updatedAt: updatedAt(),
      }),
    );
    const expected = async () => {
      const proof = await loadOverviewMetricSelectionProof(repository);
      return {
        ...proof,
        widgets: await loadStoredOverviewWidgetSelection(
          repository,
          proof.selection,
        ),
      };
    };
    const prefs: unknown[][] = [];
    const execute: SqlExecutor['execute'] = (sql, bindings) => {
      if (sql.includes('FROM healthkit_sync_checkpoints'))
        prefs.push(bindings ?? []);
      return database.execute(sql, bindings);
    };
    if (mode === 'invalid metric JSON') {
      await expect(expected()).rejects.toThrow();
      await expect(
        readSelectedOverviewProjection({ execute }, now),
      ).rejects.toThrow();
    } else {
      const exact = await expected();
      const chart = await readSelectedOverviewProjection({ execute }, now);
      expect(chart.selection).toEqual(exact.selection);
      expect(chart.workoutChoiceWitness).toBe(exact.witness);
      expect(chart.widgets).toEqual(exact.widgets);
    }
    expect(prefs).toEqual([
      ['home:metric-selection:v1', 'home:widget-selection:v1'],
    ]);
  } finally {
    close();
  }
});
