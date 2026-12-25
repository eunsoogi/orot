import '../../generatedReports/testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockEmptyRecordings';
import {
  fireEvent,
  screen,
  cleanup,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { renderRecordsRouteTest } from '../testSupport/renderRecordsRouteTest';
import { recentTestExecution } from '../testSupport/recentRecordsRouteTestSupport';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../../generatedReports/readers';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import { setupConversationSteering } from '../../storage/conversationSteeringSchema';
import { ensureConversationWorkflowResumeSchema } from '../../storage/conversationWorkflowResumeSchema';
import { setupConversationOperationJournal } from '../../storage/conversationOperationJournalSchema';
import { createConversationReadingPositionStorage } from '../../storage/conversationReadingPositionStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import {
  restoreHistoricalPatternRows,
  withCheckpointWriterHeld,
  withExclusiveReadLock,
} from '../testSupport/historicalPatternStoredFixture';
import { presentSavedHealthPattern } from '../overview/healthPatternResultPresentation';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));
jest.mock('../../encounterReview/localEncounterProtection', () => ({
  ...jest.requireActual('../../encounterReview/localEncounterProtection'),
  bindLocalProtectedDataGeneration: jest.fn(() => null),
}));
const createdAt = '2026-12-15T16:05:00.000Z';
const same = {
  ...savedHealthPattern,
  status: 'no-meaningful-difference' as const,
  presentation: 'no-meaningful-difference' as const,
  outcomeDifference: 2,
  upper: { mean: 122, count: 4 },
};

test.each([
  ['recent', false, false],
  ['catalog', false, false],
  ['recent', true, false],
  ['catalog', true, false],
  ['recent', false, true],
  ['catalog', true, true],
] as const)(
  'reopens earlier-format patterns from Records %s (scroll bootstrap %p, transient read failure %p)',
  async (entry, positionSetup, retry) => {
    const scratch = mkdtempSync(join(tmpdir(), 'orot-historical-pattern-'));
    const path = join(scratch, 'protected.sqlite');
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);
    try {
      const oldBytes = await restoreHistoricalPatternRows(path);
      const connection = openSqliteTestDatabase(path, 'deferred');
      const peer = openSqliteTestDatabase(path, 'deferred');
      const primary = guardedNativeDatabase(connection.database);
      try {
        expect(
          (await primary.execute('PRAGMA journal_mode=DELETE')).rows,
        ).toEqual([{ journal_mode: 'delete' }]);
        await prepareBorrowedDatabase(primary);
        await completeCanonicalLocalStorageSetup(
          primary,
          createRecordRepository(primary),
          () => true,
        );
        const database = agentMemoryDatabaseFacade(primary);
        // Startup already installed the workflow and reading position schema,
        // so their first use leaves the schema version as it was.
        const initialCookie = await database.execute('PRAGMA schema_version');
        await ensureConversationWorkflowResumeSchema(database);
        await setupConversationOperationJournal(database);
        await setupConversationSteering(database);
        if (positionSetup) {
          // Stock Conversation entry restores its anchor before the user opens a materials list.
          const positions = createConversationReadingPositionStorage(database);
          await expect(positions.read('selected', () => true)).resolves.toEqual(
            {
              version: 0,
              position: null,
            },
          );
        }
        expect(await database.execute('PRAGMA schema_version')).toEqual(
          initialCookie,
        );
        const unavailable = jest.fn(async () => {
          throw Error('Unexpected new data/model session');
        });
        const reader = createGeneratedReportReader(
          database,
          { data: unavailable, records: unavailable },
          db => db === database,
        );
        const read = reader.read.bind(reader);
        const failures: unknown[] = [];
        await database.execute('PRAGMA busy_timeout=0');
        const heldRead = jest
          .spyOn(reader, 'read')
          .mockImplementationOnce((...args) =>
            retry
              ? withExclusiveReadLock(
                  connection.database,
                  peer.database,
                  () => read(...args),
                  failures,
                )
              : withCheckpointWriterHeld(peer.database, () => read(...args)),
          );
        jest
          .mocked(conversationExecutionNative)
          .mockReturnValue(recentTestExecution);
        jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
        jest
          .mocked(loadRecentMaterial)
          .mockImplementation((before, options) =>
            readProtectedRecentMaterialPage(
              { database, isCurrent: () => true },
              before,
              options!,
            ),
          );
        jest
          .mocked(bindLocalProtectedDataGeneration)
          .mockReturnValue(async () => true);
        const nav = await renderRecordsRouteTest();
        if (entry === 'catalog')
          await fireEvent.press(
            screen.getByTestId('records-open-generated-reports'),
          );
        const prefix =
          entry === 'catalog' ? 'generated-report-' : 'records-recent-source-';

        for (const [id, data] of [
          ['old-ready', savedHealthPattern],
          ['old-no-difference', same],
        ] as const) {
          await fireEvent.press(
            await screen.findByTestId(prefix + 'conversation:' + id),
          );
          expect(nav.getSnapshot().currentRoute.name).toBe(
            'generated-report-detail',
          );
          if (retry && id === 'old-ready') {
            expect(
              failures.some(error =>
                /database is locked|SQLITE_BUSY/i.test(String(error)),
              ),
            ).toBe(true);
            expect(
              await screen.findByText('이 자료를 불러오지 못했어요.'),
            ).toBeVisible();
            await fireEvent.press(
              screen.getByTestId('generated-report-detail-retry'),
            );
          }
          const shown = presentSavedHealthPattern(data);
          if (!shown) throw Error('Invalid comparison fixture');
          expect(await screen.findByText(shown.statement)).toBeVisible();
          expect(screen.queryByText('이 자료를 불러오지 못했어요.')).toBeNull();
          expect(
            screen.getByTestId('generated-report-source-citation-0'),
          ).toBeVisible();
          expect(
            (
              await database.execute(
                'SELECT created_at FROM conversation_artifacts WHERE id=?',
                [id],
              )
            ).rows,
          ).toEqual([{ created_at: createdAt }]);
          await fireEvent.press(screen.getByTestId('navigation-back'));
        }
        expect(heldRead).toHaveBeenCalledTimes(retry ? 3 : 2);
        await fireEvent.press(
          await screen.findByTestId(prefix + 'conversation:old-other'),
        );
        await waitFor(() =>
          expect(
            screen.getByText('Previously committed synthetic answer'),
          ).toBeVisible(),
        );
        expect(
          (
            await database.execute(
              'SELECT id,created_at,result_json FROM conversation_artifacts ORDER BY id',
            )
          ).rows,
        ).toEqual(oldBytes);
        expect(unavailable).not.toHaveBeenCalled();
      } finally {
        await cleanup();
        peer.close();
        connection.close();
      }
    } finally {
      AppState.currentState = phase;
      jest.restoreAllMocks();
      rmSync(scratch, { force: true, recursive: true });
    }
  },
);
