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
import { memoryMadeFromRecord } from '../testSupport/memoryMadeFromRecord';

let mockCalendar: ReturnType<typeof calendarFixture> | undefined;
jest.mock('../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => mockCalendar!.bridge,
}));

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
jest.mock('../secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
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

test.each([
  ['stays when the memory goes with its recording', 'removeRecording'],
  ['goes when the person deletes the memory', 'removeMemory'],
] as const)(
  'a Daily Summary that cites a reviewed memory %s',
  async (_what, way) => {
    mockCalendar = calendarFixture();
    const directory = mkdtempSync(join(tmpdir(), 'daily-memory-'));
    const path = join(directory, 'daily.sqlite');
    try {
      let connection = openSqliteTestDatabase(path);
      let key: string;
      try {
        const { database } = connection;
        await prepareBorrowedDatabase(database);
        const { identity, repository } =
          await seedCalendarDailyReport(database);
        key = identity.key;
        const made = await memoryMadeFromRecord(
          database,
          repository,
          'source_record',
        );
        for (const [kind, id] of [
          ['reviewed_memory', made.memoryId],
          ['source_record', made.recordId],
        ])
          await database.execute(
            "INSERT INTO symptom_summary_sources VALUES ('daily-report-calendar', ?, ?)",
            [kind!, id!],
          );
        await made[way]();
      } finally {
        connection.close();
      }
      connection = openSqliteTestDatabase(path);
      try {
        const shown = await openSavedCalendarReport(connection.database, key);
        if (way === 'removeRecording')
          expect(shown).toEqual(shownSavedCalendarReport);
        else expect(shown.slice(0, 3)).toEqual([undefined, undefined, null]);
      } finally {
        connection.close();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
