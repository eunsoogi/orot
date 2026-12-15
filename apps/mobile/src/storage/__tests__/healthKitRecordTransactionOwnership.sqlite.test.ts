import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../../healthkit/commonObservations/mapper';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import { createRecordRepository } from '@orot/storage';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import {
  fixtureReceipt,
  gate,
} from '../testSupport/nativeTransactionOwnershipFixture';
import { bindProtectedLocalRepositories } from '../workoutStepAnchorContract';

test.each([false, true])(
  'a delayed HealthKit record write (awaited=%s) obeys transaction ownership',
  async shouldAwait => {
    const f = openOpSqliteFileQueue();
    const owner = guardedNativeDatabase(
      f.database,
      undefined,
      fixtureReceipt(f),
    );
    const entered = gate();
    const release = gate();
    let orphan: Promise<unknown> | undefined;
    let finished: Promise<unknown> | undefined;
    try {
      await prepareBorrowedDatabase(owner);
      const repository = bindProtectedLocalRepositories(
        createRecordRepository(owner),
        owner,
        () => true,
      );
      const sample = mapCommonObservationSample(
        'heartRate',
        healthKitSample('heartRate'),
      );
      if (sample.status !== 'mapped')
        throw new Error('Invalid synthetic sample');
      const record = toCommonObservationRecord(
        sample.observation,
        '2035-01-01T00:00:00.000Z',
      );
      f.delayWorker(async sql => {
        if (!sql.startsWith('INSERT INTO health_observations')) return;
        entered.release();
        await release.wait;
      });
      finished = commitHealthKitChanges(repository, async writer => {
        orphan = writer.put('health_observation', record);
        if (shouldAwait) await orphan;
        else await entered.wait;
        return 0;
      }).catch((error: unknown) => error);
      await entered.wait;
      // Keep the INSERT in progress until the callback has returned.
      await Promise.resolve();
      await Promise.resolve();
      release.release();
      await orphan;
      if (shouldAwait) {
        expect(await finished).toBe(0);
        expect(f.events.at(-1)?.event).toBe('COMMIT;');
        expect(
          await repository.get('health_observation', record.id),
        ).not.toBeNull();
      } else {
        expect(await finished).toEqual(
          expect.objectContaining({
            message: 'A database statement escaped its transaction.',
          }),
        );
        expect(f.events.at(-1)?.event).toBe('ROLLBACK;');
        expect(
          await repository.get('health_observation', record.id),
        ).toBeNull();
      }
    } finally {
      release.release();
      await Promise.allSettled([orphan, finished]);
      await f.close();
    }
  },
);
