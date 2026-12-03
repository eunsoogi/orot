import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../src/healthEvidence/healthContext/generation';
import { saveOverviewWidgetSelection } from '../../src/routes/overview/metricSelection';
import { readSelectedOverviewProjection } from '../../src/routes/overview/selectedOverviewSnapshot';
import { createConversationArtifactStorage } from '../../src/storage/conversationArtifactStorage';
import {
  seedPopulatedOverviewVisitWorkout,
  upgradeWorkoutId,
} from './populatedOverviewVisitWorkoutFixture';
import { seedOverviewHealth } from '../overviewFixture';
import { seedRecordsReading } from '../recordsReadingFixture';
import { fingerprint } from '../../src/aiFeatures/integration/evidenceUtils';
import { createDailyReportStorage } from '../../src/storage/dailyReportStorage';
import { createDailyReportCalendarWindow } from '../../src/healthEvidence/healthContext/dailyReportWindow';
import { answer } from '../../src/ragConversation/testSupport/structuredPossibilityReportFixture';
import { seedRoutesDailyReport } from '../routesDailyReportFixture';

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
    await ensureHealthContextGeneration(database);
    const records = createRecordRepository(database);
    await seedOverviewHealth(records, now);
    await seedRecordsReading(database);
    const dailySource = await records.get(
      'health_observation',
      'reading-observation',
    );
    if (!dailySource) throw new Error('Synthetic daily source missing.');
    // Use an observation inside the daily fixture's calendar window.
    const dayRecord = {
      ...dailySource,
      id: 'synthetic-upgrade-daily-source',
      effectiveAt: '2035-01-01T10:00:00.000Z',
      ingestedAt: '2035-01-01T11:00:00.000Z',
    };
    await records.put('health_observation', dayRecord);
    await seedRoutesDailyReport(
      database,
      dayRecord,
      'synthetic-upgrade-daily',
      'Synthetic daily observation.',
    );
    await saveOverviewWidgetSelection(
      records,
      ['sleep', 'heartRate', 'health-summary', 'possibilities'],
      () => now.toISOString(),
    );
    await seedPopulatedOverviewVisitWorkout(records, now);
    const archive = createConversationArtifactStorage(database);
    const model = { providerId: 'synthetic', modelId: 'synthetic' };
    const lease = await archive.continuousSession(
      model,
      'unused-upgrade-session',
      '2026-10-06T00:00:00.000Z',
      new AbortController().signal,
    );
    expect(lease.id).toBe('reading-session');
    const revision = fingerprint(dailySource);
    const reference = {
      sourceKind: 'personal_record' as const,
      sourceId: dailySource.id,
      evidenceId: dailySource.id,
      sourceRevision: revision,
      evidenceRevision: revision,
      reviewState: 'unreviewed' as const,
      locator: null,
      effectiveTime: null,
    };
    const lines = Object.values(answer);
    const content = lines.join('\n');
    let offset = 0;
    const ranges = lines.map(line => {
      const range = [offset, offset + line.length] as const;
      offset += line.length + 1;
      return range;
    });
    const request = {
      id: 'upgrade-possibility',
      sessionId: lease.id,
      sessionVersion: lease.version,
      createdAt: '2026-10-06T00:00:01.000Z',
      question: 'Synthetic possibility question',
    };
    await archive.startRequest(request);
    await archive.append({
      id: request.id,
      sessionId: request.sessionId,
      createdAt: request.createdAt,
      question: request.question,
      ...model,
      status: 'complete',
      answer: content,
      entryIntent: 'possibilities',
      sources: [
        {
          reference,
          records: [
            { kind: 'health_observation', id: dailySource.id, revision },
          ],
        },
      ],
      citations: [reference],
      possibilityOriginal: {
        version: 1,
        revision: fingerprint([1, content, ranges]),
        ranges,
      },
    });

    // Model the previous storage schema by removing the objects introduced
    // in version 21. This does not claim an older binary created the file.
    await database.transaction(async transaction => {
      await transaction.execute(
        'DROP TRIGGER visit_preparation_retire_appointment',
      );
      await transaction.execute('DROP TABLE visit_preparations');
      await transaction.execute('DROP TABLE visit_preparation_owners');
      await transaction.execute(
        'CREATE TABLE synthetic_overview_upgrade_fixture (seeded INTEGER NOT NULL)',
      );
      await transaction.execute(
        'INSERT INTO synthetic_overview_upgrade_fixture VALUES (1)',
      );
      await transaction.execute('PRAGMA user_version = 20');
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
