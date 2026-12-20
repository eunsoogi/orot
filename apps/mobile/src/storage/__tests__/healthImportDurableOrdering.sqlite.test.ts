import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { requestAndRefreshHealthKitAutoSync } from '../../healthkit/autoSyncSettings';
import { runHealthKitAutoSync } from '../../healthkit/autoSync';
import {
  currentHealthKitSyncResultProgress,
  getHealthKitSyncProgress,
} from '../../healthkit/syncProgress';
import {
  saveHealthKitAutoSyncSelection,
  loadHealthKitAutoSyncStatus,
} from '../../healthkit/autoSyncCheckpoint';
import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';
import {
  healthKit,
  page,
} from '../../healthkit/commonObservations/testSupport/sync';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { bindProtectedLocalRepositories } from '../workoutStepAnchorContract';

const statusStatement = "VALUES ('healthkit:auto-sync:last-status'";
const timeA = '2026-12-02T06:45:00.000Z';
const timeB = '2026-12-02T06:46:00.000Z';
test.each([
  'queued',
  'query-held',
  'newer-rolled-back',
  'route-retired-after-commit',
] as const)(
  'persists according to actual A/B SQLite admission (%s)',
  async placement => {
    const fixture = openOpSqliteFileQueue();
    const entered = deferred<undefined>();
    const held = deferred<undefined>();
    const nativePrompt = deferred<undefined>();
    let heldStatus = false;
    let routeCurrent = true;
    const receipts: unknown[][] = [];
    const owner = guardedNativeDatabase(
      fixture.database,
      undefined,
      async (work, settled) => {
        let newerStatement = false;
        try {
          await fixture.database.transaction(tx =>
            work({
              ...tx,
              async execute(sql, bindings) {
                const result = await tx.execute(sql, bindings);
                if (sql.includes(statusStatement)) {
                  receipts.push(bindings ?? []);
                  newerStatement = bindings?.[1] === timeB;
                  if (newerStatement && placement === 'newer-rolled-back')
                    throw new Error('Synthetic transaction rollback');
                }
                return result;
              },
            }),
          );
          settled('committed');
          if (newerStatement && placement === 'route-retired-after-commit')
            routeCurrent = false;
        } catch (error) {
          settled('rolled_back');
          throw error;
        }
      },
    );
    try {
      await prepareBorrowedDatabase(owner);
      const repository = bindProtectedLocalRepositories(
        createRecordRepository(owner),
        owner,
        () => true,
      );
      await saveHealthKitAutoSyncSelection(repository, ['steps'], () => timeA);
      fixture.delayWorker(async sql => {
        if (
          placement === 'queued' &&
          sql.includes(statusStatement) &&
          !heldStatus
        ) {
          heldStatus = true;
          entered.resolve(undefined);
          await held.promise;
        }
      });
      const runA = runHealthKitAutoSync({
        repository,
        now: () => timeA,
        healthKit: {
          ...healthKit([]),
          async querySampleChanges() {
            if (placement !== 'queued') {
              entered.resolve(undefined);
              await held.promise;
            }
            return page({ cursor: 'synthetic-steps' });
          },
        },
      });
      await entered.promise;
      const runB = requestAndRefreshHealthKitAutoSync(['steps'], {
        repository,
        now: () => timeB,
        progressOwnerCurrent: () => routeCurrent,
        healthKit: {
          ...healthKit([]),
          async requestReadAuthorizations() {
            nativePrompt.resolve(undefined);
            throw new Error('Synthetic authorization failure');
          },
        },
      });
      await nativePrompt.promise;
      if (placement !== 'queued') {
        expect((await runB).status).toBe('retryable');
        expect(
          await loadHealthKitAutoSyncStatus(createRecordRepository(owner)),
        ).toEqual(
          placement === 'newer-rolled-back'
            ? null
            : { status: 'retryable', updatedAt: timeB },
        );
      }
      held.resolve(undefined);
      // A cannot claim a receipt when B confirmed before A's status admission.
      const aRetired =
        placement === 'query-held' ||
        placement === 'route-retired-after-commit';
      const resultA = await runA;
      expect(resultA.status).toBe(aRetired ? 'skipped' : 'complete');
      if (aRetired) {
        expect(currentHealthKitSyncResultProgress(resultA)).toBe(false);
        expect(getHealthKitSyncProgress().phase).toBe('idle');
        expect(getHealthKitSyncProgress().runSettlement).toBeUndefined();
      }
      expect((await runB).status).toBe('retryable');
      const remount = createRecordRepository(owner);
      const expected =
        placement === 'newer-rolled-back'
          ? { status: 'complete', updatedAt: timeA }
          : { status: 'retryable', updatedAt: timeB };
      expect(receipts).toEqual(
        placement === 'queued'
          ? [
              ['complete', timeA],
              ['retryable', timeB],
            ]
          : placement === 'newer-rolled-back'
            ? [
                ['retryable', timeB],
                ['complete', timeA],
              ]
            : [['retryable', timeB]],
      );
      expect(await loadHealthKitAutoSyncStatus(remount)).toEqual(expected);
      const { DatabaseSync } = require('node:sqlite');
      const reopened = new DatabaseSync(fixture.filename, { readOnly: true });
      try {
        expect(
          reopened
            .prepare(
              "SELECT value AS status, updated_at AS updatedAt FROM healthkit_sync_checkpoints WHERE checkpoint_key = 'healthkit:auto-sync:last-status'",
            )
            .get(),
        ).toEqual(expected);
      } finally {
        reopened.close();
      }
    } finally {
      held.resolve(undefined);
      await fixture.close();
    }
  },
);
