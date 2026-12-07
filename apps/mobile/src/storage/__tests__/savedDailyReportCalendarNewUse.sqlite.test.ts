import type { PersistedMemoryRecord } from '@orot/agent-memory';
import { createManualHistoryRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { assertGeneratedVisitQuestionSource } from '../../agent/visitQuestions/generatedVisitQuestionValidation';
import { directMemoryParentsAvailable } from '../agentMemoryDirectParents';
import { storeCalendarAccess } from '../calendarAccessRecord';
import {
  seedCalendarDailyReport,
  shownSavedCalendarReport as shown,
} from '../testSupport/calendarDailyReportSeed';
import { visitQuestionCiting } from '../testSupport/savedCalendarCitations';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));
let mockCalendar: ReturnType<typeof calendarFixture> | undefined;
jest.mock('../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => mockCalendar!.bridge,
}));

/** Calendar state when a saved Calendar-built Daily Report is newly used.
 * `allowed` range reads still have access; later ones are denied. `reads`
 * is how many range reads the use makes when access is withdrawn. */
const cases = {
  'access kept': { allowed: Infinity, kept: true, reads: undefined },
  'withdrawal stored': { allowed: 0, kept: true, reads: 0 },
  'first read denied': { allowed: 0, kept: true, reads: 1 },
  'lost at the opening proof': { allowed: 1, kept: true, reads: 2 },
  'lost at the final proof': { allowed: 2, kept: true, reads: 3 },
  'Calendar event edited': { allowed: Infinity, kept: false, reads: undefined },
} as const;
type Case = keyof typeof cases;
const uses = ['new bookmark', 'new visit question', 'memory parent'] as const;

test.each(
  (Object.keys(cases) as Case[]).flatMap(how =>
    uses.map(use => [use, how] as const),
  ),
)(
  'a %s uses the saved Daily as saved when Calendar access is withdrawn (%s)',
  async (use, how) => {
    const { allowed, kept, reads: expectedReads } = cases[how];
    mockCalendar = calendarFixture();
    const list = mockCalendar.bridge.listEventsInRange;
    let counting = false;
    let reads = 0;
    const calendarReads = jest
      .spyOn(mockCalendar.bridge, 'listEventsInRange')
      .mockImplementation(async (...range) => {
        const result = await list(...range);
        if (!counting) return result;
        // No store notification precedes either answer.
        if (how === 'Calendar event edited')
          return {
            ...result,
            events: result.events.map(item => ({
              ...item,
              calendarStatus: 'confirmed' as const,
            })),
          };
        return reads++ < allowed ? result : { ...result, access: 'denied' };
      });
    const connection = openSqliteTestDatabase(':memory:');
    try {
      const database = connection.database;
      await runMigrations(database);
      const seeded = await seedCalendarDailyReport(database, {
        bookmarked: false,
      });
      if (how === 'withdrawal stored')
        await storeCalendarAccess(database, 'denied');
      const markers = async () =>
        (
          await database.execute(
            'SELECT id FROM conversation_invalid_summaries',
          )
        ).rows.length;
      const source = visitQuestionCiting(seeded.saved)
        .generatedArtifactSources![0]!;
      const usable = async () => {
        if (use === 'new bookmark') return seeded.bookmark();
        if (use === 'memory parent')
          return directMemoryParentsAvailable(database, {
            meta: {
              provenance: {
                sourceIds: [
                  `generated-artifact:generated_summary:${seeded.saved.runId}`,
                ],
              },
            },
          } as unknown as PersistedMemoryRecord);
        const item = {
          sourceId: source.id,
          evidenceId: source.id,
          sourceRevision: source.revision,
          evidenceRevision: source.revision,
          locator: { kind: 'generated_artifact', type: source.type },
        };
        return assertGeneratedVisitQuestionSource(
          item as never,
          { generatedArtifactSource: source } as never,
          database,
          createManualHistoryRepository(database),
        ).then(
          () => true,
          () => false,
        );
      };
      counting = true;
      expect(await usable()).toBe(kept);
      counting = false;
      // Withdrawal reads no events, and only a change seen with access
      // invalidates; the saved visit question that cites it stays.
      if (expectedReads !== undefined) expect(reads).toBe(expectedReads);
      expect(await markers()).toBe(kept ? 0 : 1);
      const [, , daily, questions] = await seeded.open();
      expect(daily).toBe(shown[2]);
      if (kept) expect(questions).toEqual(shown[3]);
      else expect(questions).not.toEqual(shown[3]);
    } finally {
      calendarReads.mockRestore();
      connection.close();
      mockCalendar = undefined;
    }
  },
);
