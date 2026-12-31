import { createRecordRepository, insertMeal } from '@orot/storage';
import {
  mealWith,
  photo,
  hash,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';
import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { saveRecordingSource } from '../../../recording/recordingPersistence';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { ensureStepEndIndex, stepRowsByEnd } from '../stepEndIndex';

const at = '2026-01-15T12:00:00.000Z';

test('what a person saves while the step index is created waits and is then saved', async () => {
  const queue = openOpSqliteFileQueue({ threaded: true });
  const database = guardedNativeDatabase(queue.database);
  await withMigratedConnection(
    { database, close: () => queue.close() },
    async () => {
      const repository = createRecordRepository(database);
      await completeCanonicalLocalStorageSetup(
        database,
        repository,
        () => true,
      );
      const saves: Promise<unknown>[] = [];
      const order: string[] = [];
      const save = (name: string, work: Promise<unknown>) =>
        saves.push(work.then(() => order.push(name)));
      queue.observeSubmit(query => {
        if (!query.startsWith('CREATE INDEX health_context_step_ends')) return;
        queue.observeSubmit();
        save(
          'measurement',
          repository.put(
            'health_observation',
            healthObservation('weight', 'body_mass', at, 'manual', 'imported'),
          ),
        );
        save(
          'meal',
          insertMeal(
            database,
            mealWith('meal', [photo('meal', 0, hash('1'))]),
            [photo('meal', 0, hash('1'))],
          ),
        );
        save(
          'recording',
          saveRecordingSource(
            {
              id: 'recording',
              startedAt: at,
              completedAt: at,
              durationMs: 1000,
              fileProtection: 'complete',
              excludedFromBackup: false,
            } as Parameters<typeof saveRecordingSource>[0],
            async () => repository,
          ),
        );
      });
      queue.observeControl(control => order.push(control));
      await ensureStepEndIndex(database, () => true);
      expect(saves).toHaveLength(3);
      await Promise.all(saves);
      queue.observeControl();
      expect(await stepRowsByEnd(database)).toBeDefined();
      // The creation has committed before the first of them was written.
      expect(order.indexOf('COMMIT;')).toBeLessThan(
        order.findIndex(entry => /^[a-z]/u.test(entry)),
      );
      expect(await repository.get('health_observation', 'weight')).toBeTruthy();
      expect(await repository.get('source_record', 'recording')).toBeTruthy();
      expect(
        (await database.execute("SELECT 1 FROM meal_entries WHERE id = 'meal'"))
          .rows,
      ).toHaveLength(1);
    },
  );
});
