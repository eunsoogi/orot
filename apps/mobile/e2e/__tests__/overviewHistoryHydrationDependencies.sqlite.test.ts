import { createDailyReportIdentity } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../packages/storage/__tests__/sqliteTestDatabase';
import { overviewHistoryHydrationDependencies } from '../overviewHistoryHydrationDependencies';
import { seedOverviewHistoryHydration } from '../overviewHistoryHydrationSeed';
import { createDailyReportFeature } from '../../src/aiFeatures/integration/dailyReportFeature';
import {
  openDailyReportDatabase,
  openDailyReportPresentationOwner,
} from '../../src/aiFeatures/integration/openDailyReportDatabase';

jest.mock('../../src/aiFeatures/integration/openDailyReportDatabase', () => ({
  openDailyReportDatabase: jest.fn(),
  openDailyReportPresentationOwner: jest.fn(),
}));

/** The fixture gates the actual presentation service, not a replaced SQL
 * reader or a model tool. Back must end the old signal before reopening. */
test('long History holds its saved revision, cancels without a read, and reopens through the protected owner', async () => {
  const fixture = openSqliteTestDatabase(':memory:');
  const held: Array<{ signal: AbortSignal; release(): void }> = [];
  const wait = jest.fn(
    (signal: AbortSignal) =>
      new Promise<void>(resolve => {
        const release = () => {
          signal.removeEventListener('abort', release);
          resolve();
        };
        signal.addEventListener('abort', release, { once: true });
        held.push({ signal, release });
      }),
  );
  try {
    await runMigrations(fixture.database);
    const target = await seedOverviewHistoryHydration(
      fixture.database,
      createRecordRepository(fixture.database),
      'long',
    );
    if (!target) throw new Error('Expected the actual saved History target');
    const current = () => true;
    jest.mocked(openDailyReportPresentationOwner).mockResolvedValue({
      database: fixture.database,
      current,
    });
    jest.mocked(openDailyReportDatabase).mockImplementation(async capture => {
      capture?.(current);
      return fixture.database;
    });
    const feature = createDailyReportFeature(
      {
        async authorize() {
          throw new Error('History cannot request a provider');
        },
      },
      {},
    );
    const original = jest.spyOn(feature, 'lookup');
    const services = {
      dailyReport: feature,
      sendRagMessage: jest.fn(),
      loadSavedVisitQuestions: jest.fn(),
    };
    const dependency = overviewHistoryHydrationDependencies(target, wait);
    const report = dependency.conversationFixture!(services).dailyReport!;

    const first = new AbortController();
    const pending = report.lookup(
      target.identity,
      first.signal,
      'overview-presentation',
    );
    expect(wait).toHaveBeenCalledWith(first.signal);
    expect(original).not.toHaveBeenCalled();
    first.abort();
    await expect(pending).resolves.toEqual({ status: 'error' });
    expect(openDailyReportPresentationOwner).not.toHaveBeenCalled();

    const second = new AbortController();
    const reopened = report.lookup(
      target.identity,
      second.signal,
      'overview-presentation',
    );
    expect(held.map(read => read.signal)).toEqual([
      first.signal,
      second.signal,
    ]);
    expect(original).not.toHaveBeenCalled();
    held[1]!.release();
    await expect(reopened).resolves.toMatchObject({
      status: 'saved',
      runId: target.runId,
      revision: target.revision,
    });
    expect(original).toHaveBeenLastCalledWith(
      target.identity,
      second.signal,
      'overview-presentation',
    );
    expect(openDailyReportPresentationOwner).toHaveBeenCalledTimes(1);

    // Only the seeded long identity and saved-presentation mode may wait.
    const other = createDailyReportIdentity('2035-01-02', 'UTC');
    await expect(
      report.lookup(other, second.signal, 'overview-presentation'),
    ).resolves.toMatchObject({ status: 'missing' });
    expect(original).toHaveBeenLastCalledWith(
      other,
      second.signal,
      'overview-presentation',
    );
    await report.lookup(target.identity, second.signal, 'saved-source');
    expect(original).toHaveBeenLastCalledWith(
      target.identity,
      second.signal,
      'saved-source',
    );
    expect(wait).toHaveBeenCalledTimes(2);
    expect(
      overviewHistoryHydrationDependencies(undefined, wait)
        .conversationFixture!(services).dailyReport,
    ).toBe(feature);
  } finally {
    fixture.close();
  }
});
