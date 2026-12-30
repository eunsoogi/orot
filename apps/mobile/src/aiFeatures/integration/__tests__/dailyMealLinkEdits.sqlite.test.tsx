import '../../../../test-support/mocks/safeArea';
import * as secure from '../../../storage/secureDatabase';
import { undoMealDeletion, type SqlDatabase } from '@orot/storage';
import { calendarFixture } from '../testSupport/dailyReportCalendarTestFixture';
import {
  dailyMealLinks,
  lunchEdits,
  uneditedLunch,
} from '../testSupport/dailyMealLinks';
import {
  dailyMealFormats,
  type DailyMealFormat,
} from '../testSupport/lockedDailySources';
import {
  addMealsAtSameInstant,
  editStoredMeal,
  mealDeletions,
} from '../testSupport/visitMealChanges';
import { withLockedDailyReport } from '../testSupport/withLockedDailyReport';
import { pairRows } from '../../../../test-support/pairRows';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
  readIsolatedOverview: {},
}));
let mockCalendar: ReturnType<typeof calendarFixture>;
jest.mock('../../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => mockCalendar.bridge,
}));
jest.mock('../../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));

jest.setTimeout(60_000);
beforeEach(() => {
  mockCalendar = calendarFixture();
});
afterEach(() => jest.restoreAllMocks());

const { signal } = new AbortController();
const photo = 'Synthetic photo: saved observation';
const lunch = 'Synthetic lunch';
const each = (changes: readonly string[]) =>
  pairRows(dailyMealFormats, changes);
const others = (format: DailyMealFormat) =>
  format === 'names only' ? [] : ['Synthetic dinner'];

/** Shows the links, changes the lunch, presses the link that is already shown,
 * and lists and presses again. */
const afterChange = (
  format: DailyMealFormat,
  change: (database: SqlDatabase) => Promise<unknown>,
  expected: { readonly listed: boolean; readonly shows: unknown },
) =>
  withLockedDailyReport(
    'photo and meal',
    'on-device',
    async ({ identity, app }) => {
      const running = await app();
      const links = dailyMealLinks(running, identity);
      const database = await secure.openLocalAgentMemoryDatabase();
      const saved = async () =>
        JSON.stringify(
          (
            await database.execute(
              'SELECT h.revision, r.id, r.result_json FROM daily_report_heads h JOIN symptom_summary_runs r ON r.id = h.active_run_id',
            )
          ).rows,
        );
      /** What a model, a tool or a new result gets, which ask without a mode:
       * the record of the report, and never a meal. */
      const forModels = async () => {
        const { runId, revision } = running.report;
        const given = await running.dailyReportSources!(
          identity,
          runId,
          revision,
          signal,
        );
        return given.status === 'current'
          ? given.sources.map(({ sourceKind }) => sourceKind)
          : given.status;
      };
      const all = links.names(photo, lunch, ...others(format));
      const report = await saved();
      expect(report.includes('확인된 합계는 열량 600 kcal')).toBe(
        format !== 'names only',
      );
      const given = await forModels();
      expect(given).toHaveLength(1);

      const before = await links.render();
      expect(await links.list()).toEqual(all);
      await change(database);
      expect(await links.press(lunch)).toEqual(expected.shows);
      await before.unmount();

      const after = await links.render();
      expect(await links.list()).toEqual(
        expected.listed ? all : links.names(photo, ...others(format)),
      );
      if (expected.listed)
        expect(await links.press(lunch)).toEqual(expected.shows);
      await after.unmount();
      expect(await forModels()).toEqual(given);
      expect(await saved()).toBe(report);
    },
    { meals: format },
  );

test.each(each(Object.keys(lunchEdits)))(
  'a meal kept as %s stays listed under its saved name and opens after an edit: %s',
  (format, edit) => {
    const { patch, lines } = lunchEdits[edit]!;
    const updatedAt = '2035-01-01T10:00:00.000Z';
    return afterChange(
      format,
      database => editStoredMeal(database, { updatedAt, ...patch }, 'lunch'),
      { listed: true, shows: lines },
    );
  },
);

test.each(each(Object.keys(mealDeletions)))(
  'a meal kept as %s is missing and no longer listed once it is %s',
  (format, deletion) =>
    afterChange(
      format,
      database => mealDeletions[deletion]!(database, 'lunch'),
      { listed: false, shows: 'missing' },
    ),
);

test.each(dailyMealFormats)(
  'a meal kept as %s opens again after its deletion is undone',
  format =>
    afterChange(
      format,
      async database => {
        await mealDeletions['soft-deleted']!(database, 'lunch');
        await undoMealDeletion(database, 'lunch');
      },
      { listed: true, shows: uneditedLunch },
    ),
);

/** Rows that no one edited and that are still kept. */
const unusualRows: Record<string, (database: SqlDatabase) => Promise<unknown>> =
  {
    'a menu that no longer parses': database =>
      database.execute(
        "UPDATE meal_entries SET payload_json = json_set(payload_json, '$.menuItems[0].portion', 'x') WHERE id = 'lunch'",
      ),
    'another creation time than its row': database =>
      database.execute(
        "UPDATE meal_entries SET payload_json = json_set(payload_json, '$.createdAt', '2026-12-07T05:00:00.000Z') WHERE id = 'lunch'",
      ),
    'one other meal at its instant': database =>
      addMealsAtSameInstant(database, 1, 'lunch'),
    'more than 20 other meals at its instant': database =>
      addMealsAtSameInstant(database, 21, 'lunch'),
  };

test.each(each(Object.keys(unusualRows)))(
  'a meal kept as %s opens with %s',
  (format, row) =>
    afterChange(format, unusualRows[row]!, {
      listed: true,
      shows: uneditedLunch,
    }),
);
