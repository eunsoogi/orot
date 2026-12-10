import { createDailyReportIdentity } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { createReplyNotificationLedger } from '../../../replyNotifications/replyNotificationLedger';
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
      await runMigrations(database);
      await database.execute('PRAGMA temp_store = MEMORY');
      await policy.claim('synthetic-startup-reply');
      let startup: Promise<unknown> | undefined;
      let observations = 0;
      hooks.afterStatement = query => {
        if (
          /SELECT r\.id, r\.payload_json/.test(query) &&
          /FROM health_observations r/.test(query)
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
      expect(result).toBe(mutation === 'saved health record');
      expect(observations).toBe(1);
    } finally {
      fixture.close();
    }
  },
);
