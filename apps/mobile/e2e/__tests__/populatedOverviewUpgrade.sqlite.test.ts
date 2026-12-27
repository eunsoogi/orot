import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../packages/storage/__tests__/sqliteTestDatabase';
import { readSelectedOverviewProjection } from '../../src/routes/overview/selectedOverviewSnapshot';
import { createConversationArtifactStorage } from '../../src/storage/conversationArtifactStorage';
import { upgradeWorkoutId } from '../populatedOverviewVisitWorkoutFixture';
import { seedPopulatedOverview } from '../populatedOverviewSeed';
import { createDailyReportStorage } from '../../src/storage/dailyReportStorage';
import { createDailyReportCalendarWindow } from '../../src/healthEvidence/healthContext/dailyReportWindow';
import { answer } from '../../src/ragConversation/testSupport/structuredPossibilityReportFixture';

const { existsSync } = require('node:fs') as {
  existsSync(path: string): boolean;
};
const now = new Date('2035-01-01T12:00:00.000Z');

async function seedPreviousSchema(filename: string) {
  if (existsSync(filename))
    throw new Error('Seed requires a new fixture file.');
  const seed = openSqliteTestDatabase(filename);
  try {
    const { database } = seed;
    await runMigrations(database);
    await seedPopulatedOverview(database, now, '2035-01-01', 'UTC');

    const { rows } = await database.execute('PRAGMA user_version');
    const version = rows[0]?.user_version;
    if (version !== 21 && version !== 23)
      throw new Error('Expected the previous or current fixture schema.');
    await database.transaction(async transaction => {
      // Current-branch CI models the prior schema. The old-source seed
      // exercises version 21 directly and leaves its schema intact.
      if (version === 23) {
        // Dropping the meal tables of versions 22 and 23 also drops their indexes and triggers.
        for (const table of [
          'meal_photos',
          'meal_entries',
          'meal_photo_exclusions',
          'custom_foods',
        ])
          await transaction.execute(`DROP TABLE ${table}`);
        await transaction.execute('PRAGMA user_version = 21');
      }
      await transaction.execute(
        'CREATE TABLE synthetic_overview_upgrade_fixture (seeded INTEGER NOT NULL)',
      );
      await transaction.execute(
        'INSERT INTO synthetic_overview_upgrade_fixture VALUES (1)',
      );
    });
  } finally {
    seed.close();
  }
}

async function verifyStoredOverview(
  filename: string,
  expectedUpgrade: boolean,
) {
  if (!existsSync(filename))
    throw new Error('Seed the fixture before opening it.');
  const { database, close } = openSqliteTestDatabase(filename);
  try {
    expect(
      (
        await database.execute(
          'SELECT seeded FROM synthetic_overview_upgrade_fixture',
        )
      ).rows,
    ).toEqual([{ seeded: 1 }]);
    const observe = jest.fn();
    await runMigrations(database, observe);
    expect(observe.mock.calls).toEqual(
      expectedUpgrade ? [[true], [false]] : [],
    );
    const records = createRecordRepository(database);
    expect(await records.get('appointment', 'appointment-1')).toBeTruthy();
    expect(
      await records.get('health_observation', 'synthetic-upgrade-daily-source'),
    ).toBeTruthy();
    expect(
      await createConversationArtifactStorage(database).read(
        'reading-summary-turn',
      ),
    ).toMatchObject({
      healthSummary: { summaryId: 'reading-summary' },
    });
    expect(
      await createConversationArtifactStorage(database).read(
        'upgrade-possibility',
      ),
    ).toMatchObject({
      answer: Object.values(answer).join('\n'),
      entryIntent: 'possibilities',
    });
    const calendar = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: now.toISOString(),
    });
    if (calendar.status !== 'ready')
      throw new Error('Synthetic day unavailable.');
    expect(
      await createDailyReportStorage(database).lookup(
        calendar.context.identity,
      ),
    ).toMatchObject({
      status: 'saved',
      runId: 'synthetic-upgrade-daily',
    });
    expect(await records.list('visit_question')).toHaveLength(1);
    expect(await records.list('health_observation')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provenance: expect.objectContaining({
            sourceRecordIds: [upgradeWorkoutId],
          }),
        }),
      ]),
    );
    const projection = await readSelectedOverviewProjection(database, now);
    expect(projection.widgets).toEqual([
      'sleep',
      'heartRate',
      'health-summary',
      'possibilities',
    ]);
    expect(projection.chart.metrics.sleep).toBeDefined();
    expect(projection.chart.metrics.heartRate).toBeDefined();
  } finally {
    close();
  }
}

test('populated Overview records survive schema upgrade and immediate storage reopen', async () => {
  // Opt-in phases allow separate host processes to use the exact same fixture.
  const { env } = require('node:process') as {
    env: Record<string, string | undefined>;
  };
  const filename = env.OROT_TEST_OVERVIEW_UPGRADE_DB;
  const phase = env.OROT_TEST_OVERVIEW_UPGRADE_PHASE;
  if (filename || phase) {
    if (!filename) throw new Error('Missing synthetic fixture path.');
    if (phase === 'seed') return seedPreviousSchema(filename);
    if (phase === 'upgrade' || phase === 'reopen')
      return verifyStoredOverview(filename, phase === 'upgrade');
    throw new Error('Expected seed, upgrade, or reopen phase.');
  }
  const directory = mkdtempSync(join(tmpdir(), 'orot-overview-upgrade-'));
  try {
    const path = join(directory, 'overview.sqlite');
    await seedPreviousSchema(path);
    await verifyStoredOverview(path, true);
    await verifyStoredOverview(path, false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
