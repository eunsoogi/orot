// The fixture substitutes only native Calendar and the fingerprint bridge.
import { calendarFixture } from '../testSupport/dailyReportCalendarTestFixture';
import {
  createRecordRepository,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { createDailyReportIdentity } from '@orot/domain';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { dailyReportAtomicSaveConsent } from '../testSupport/dailyReportAtomicSaveConsent';
import {
  atomicReportService,
  changeBeforeReportSave,
  edited,
  outside,
  readAtomicReportPersistence,
} from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { prepareUnrelatedReportWrites } from '../testSupport/unrelatedReportWrites';

const runId = 'synthetic-run';
const identity = createDailyReportIdentity('2035-01-01', 'UTC');

/** One report whose data changes while the model answers or right before the save. */
async function report(
  remote: boolean,
  moment: 'model wait' | 'before save',
  change: (f: {
    database: SqlDatabase;
    records: RecordRepository;
    calendar: ReturnType<typeof calendarFixture>;
    unrelated: Awaited<ReturnType<typeof prepareUnrelatedReportWrites>>;
    withdraw(): void;
    stop(): void;
  }) => unknown,
) {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await prepareReportDatabase(connection.database);
    const unrelated = await prepareUnrelatedReportWrites(connection.database);
    const calendar = calendarFixture();
    const owner = dailyReportAtomicSaveConsent(false, remote);
    const controller = new AbortController();
    const apply = async () =>
      change({
        database: connection.database,
        records: createRecordRepository(connection.database),
        calendar,
        unrelated,
        withdraw: owner.switchSelection,
        stop: () => controller.abort(),
      });
    const save = changeBeforeReportSave(connection.database, apply);
    const model = reportProvider();
    const answer = model.generate.bind(model);
    const generate = jest
      .spyOn(model, 'generate')
      .mockImplementation(async (...args) => {
        if (moment === 'model wait') await apply();
        const reply = await answer(...args);
        if (moment === 'before save') save.replied();
        return reply;
      });
    const outcome = await atomicReportService(
      save.database,
      model,
      runId,
      remote,
      owner.auth,
      calendar,
      owner.selectionWitness,
      owner.live,
    )(reportRequest(controller.signal));
    if (moment === 'before save') expect(save.changed()).toBe(true);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(calendar.listeners.size).toBe(0);
    return {
      outcome,
      stored: await readAtomicReportPersistence(connection.database, runId),
      shown: await createDailyReportStorage(connection.database).lookup(
        identity,
        undefined,
        'overview-presentation',
      ),
    };
  } finally {
    connection.close();
  }
}

const changes = {
  'a cited record edited': f => f.records.put('health_observation', edited),
  'a cited record deleted': f =>
    f.records.delete('health_observation', reportObservation.id),
  'a record of another day added': f =>
    f.records.put('health_observation', outside('another')),
  'a turn of another conversation saved': f => f.unrelated.turn(),
  'a memory saved': f => f.unrelated.memory(),
  'the calendar changed': async f => f.calendar.change(),
} satisfies Record<string, Parameters<typeof report>[2]>;

describe.each([false, true])('remote=%s', remote => {
  test.each(
    (['model wait', 'before save'] as const).flatMap(moment =>
      Object.entries(changes).map(
        ([name, change]) => [name, moment, change] as const,
      ),
    ),
  )('%s during the %s: the report is shown and saved', async (...row) => {
    const [, moment, change] = row;
    const { outcome, stored, shown } = await report(remote, moment, change);
    expect(outcome).toMatchObject({ status: 'completed' });
    expect(stored).toEqual({
      heads: [{ active_run_id: runId }],
      row: [{ id: runId }],
    });
    expect(shown).toMatchObject({ status: 'saved', runId });
    if (outcome.status === 'completed' && shown.status === 'saved')
      expect(shown.report).toEqual(outcome.report);
  });

  test('a report that arrived before the consent was withdrawn is saved', async () => {
    const { outcome, stored } = await report(remote, 'before save', f =>
      f.withdraw(),
    );
    expect(outcome).toMatchObject({ status: 'completed' });
    expect(stored.heads).toEqual([{ active_run_id: runId }]);
  });

  test('a stopped report is not saved', async () => {
    const { outcome, stored } = await report(remote, 'before save', f =>
      f.stop(),
    );
    expect(outcome).toMatchObject({ status: 'failed', code: 'cancelled' });
    expect(stored).toEqual({ heads: [], row: [] });
  });

  test('a report is not saved after all local data was cleared', async () => {
    const { outcome, stored } = await report(remote, 'before save', f =>
      f.database.execute(
        'UPDATE conversation_artifact_generation SET generation = generation + 1 WHERE singleton = 1',
      ),
    );
    expect(outcome).toMatchObject({ status: 'failed' });
    expect(stored).toEqual({ heads: [], row: [] });
  });
});
