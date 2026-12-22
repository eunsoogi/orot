import '../../../test-support/mocks/deviceKeychain';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import {
  openSavedCalendarReport,
  seedCalendarDailyReport,
  shownSavedCalendarReport,
} from '../testSupport/calendarDailyReportSeed';

let mockCalendar: ReturnType<typeof calendarFixture> | undefined;
jest.mock('../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => mockCalendar!.bridge,
}));

const cited = 'synthetic-observation';
type Repository = Awaited<
  ReturnType<typeof seedCalendarDailyReport>
>['repository'];

test.each<[string, (repository: Repository) => Promise<unknown>]>([
  ['the person', repository => repository.delete('health_observation', cited)],
  [
    'Apple Health sync',
    repository =>
      commitHealthKitChanges(repository, async writer =>
        Number(await writer.delete('health_observation', cited)),
      ),
  ],
])(
  'a Daily Summary shows its saved text everywhere after its record is deleted by %s',
  async (_way, remove) => {
    mockCalendar = calendarFixture();
    const directory = mkdtempSync(join(tmpdir(), 'daily-report-'));
    const path = join(directory, 'daily.sqlite');
    try {
      let connection = openSqliteTestDatabase(path);
      let identity: Awaited<
        ReturnType<typeof seedCalendarDailyReport>
      >['identity'];
      try {
        await prepareBorrowedDatabase(connection.database);
        const seeded = await seedCalendarDailyReport(connection.database);
        identity = seeded.identity;
        await remove(seeded.repository);
      } finally {
        connection.close();
      }
      connection = openSqliteTestDatabase(path);
      try {
        const { database } = connection;
        // Overview, both bookmark reads and the question that cites the day.
        expect(await openSavedCalendarReport(database, identity.key)).toEqual(
          shownSavedCalendarReport,
        );
        const reader = createGeneratedReportReader(
          database,
          { data: jest.fn(), records: jest.fn() },
          () => true,
        );
        const row = (await reader.list()).find(
          entry => entry.id === 'daily-report-calendar',
        );
        expect(row).toMatchObject({ unavailable: false });
        const controller = new AbortController();
        const detail = await reader.read(row!, controller.signal, jest.fn());
        controller.abort();
        expect(JSON.stringify(detail)).toContain('Original report');
        const { rows } = await database.execute(
          'SELECT id FROM health_observations WHERE id = ?',
          [cited],
        );
        expect(rows).toEqual([]);
      } finally {
        connection.close();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
