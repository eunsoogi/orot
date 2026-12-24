import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createDailyReportIdentity } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { createReplyNotificationLedger } from '../../../replyNotifications/replyNotificationLedger';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { readDailyOverviewEligibility } from '../dailyReportOverviewEligibility';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';

const identity = createDailyReportIdentity('2035-01-01', 'UTC');

test.each(['reply-ledger recovery', 'saved health record'] as const)(
  'Daily eligibility admits the current snapshot after queued startup work: %s',
  async mutation => {
    const fixture = openFinalSaveSqlite(true);
    const { database, hooks } = fixture;
    const facade = agentMemoryDatabaseFacade(database);
    const policy = createReplyNotificationLedger(database);
    const repository = createRecordRepository(database);
    try {
      await prepareBorrowedDatabase(database);
      await completeCanonicalLocalStorageSetup(
        database,
        repository,
        () => true,
      );
      // The native authorizer rejects these in owned transactions. The pinned
      // host SQLite has no JS authorizer API, so inject that rejection before executing.
      hooks.beforeStatement = query => {
        if (/\b(?:PRAGMA\s+temp_store|pragma_temp_store)\b/i.test(query))
          throw new Error('not authorized');
      };
      await policy.claim('synthetic-startup-reply');
      let startup: Promise<unknown> | undefined;
      let observations = 0;
      hooks.afterStatement = query => {
        if (
          /SELECT r\.id, r\.payload_json/.test(query) &&
          /\bhealth_observations r\b/.test(query)
        )
          observations++;
      };
      const read = facade.transaction;
      // Control only scheduling: the real startup mutation and Daily query
      // both use the same native-settled guard and real SQLite transactions.
      facade.transaction = async work => {
        startup =
          mutation === 'reply-ledger recovery'
            ? policy.recover()
            : repository.put('health_observation', reportObservation);
        await Promise.resolve();
        await read(work);
      };
      const result = await readDailyOverviewEligibility({
        identity,
        signal: new AbortController().signal,
        now: '2035-01-01T16:00:00Z',
        timeZone: 'UTC',
        openOwner: async () => ({ database: facade, current: () => true }),
      });
      await startup;
      expect(startup).toBeDefined();
      if (mutation === 'reply-ledger recovery')
        expect(await policy.retries()).toEqual(['synthetic-startup-reply']);
      expect(result).toBe(
        mutation === 'saved health record' ? 'today' : 'none',
      );
      expect(observations).toBe(1);
    } finally {
      fixture.close();
    }
  },
);

test('Daily refuses to read private sources after the connection loses its TEMP witness', async () => {
  const { database, close, hooks } = openFinalSaveSqlite(true);
  try {
    await prepareBorrowedDatabase(database);
    await completeCanonicalLocalStorageSetup(
      database,
      createRecordRepository(database),
      () => true,
    );
    const check = () =>
      readDailyOverviewEligibility({
        identity,
        signal: new AbortController().signal,
        now: '2035-01-01T16:00:00Z',
        timeZone: 'UTC',
        openOwner: async () => ({ database, current: () => true }),
      });
    expect(await check()).toBe('none');
    await database.execute('PRAGMA temp_store = FILE');
    const statements: string[] = [];
    hooks.afterStatement = query => statements.push(query);
    expect(await check()).toBeUndefined();
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain('sqlite_temp_master');
  } finally {
    close();
  }
});
