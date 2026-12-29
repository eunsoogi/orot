import '../../../../test-support/mocks/safeArea';
import { screen, waitFor } from '@testing-library/react-native';
import { t } from '../../../i18n';
import {
  dailyVersionsDeletedWith,
  deleteDailyVersions,
} from '../../../storage/dailyReportDayDeletion';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import * as secure from '../../../storage/secureDatabase';
import { dailyMealLinks, uneditedLunch } from '../testSupport/dailyMealLinks';
import { calendarFixture } from '../testSupport/dailyReportCalendarTestFixture';
import type { DailyReportSeed } from '../testSupport/lockedDailySources';
import { withLockedDailyReport } from '../testSupport/withLockedDailyReport';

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

type Fixture = Parameters<Parameters<typeof withLockedDailyReport>[2]>[0];
type Running = Awaited<ReturnType<Fixture['app']>>;
type Event = (f: Fixture, running: Running) => Promise<unknown>;

const rows = {
  meal: ['Synthetic lunch', uneditedLunch],
  photo: [
    'Synthetic photo: saved observation',
    expect.arrayContaining(['saved observation']),
  ],
} as const;
/** A press checks the report once before it reads the row and once after. The
 * open screen of a photo does the same around the stored image. */
const places = {
  before: 1,
  after: 2,
  'before the image': 3,
  'after the image': 4,
} as const;

const replace: Event = async ({ identity }, { report }) => {
  const storage = createDailyReportStorage(
    await secure.openLocalAgentMemoryDatabase(),
  );
  const saved = await storage.lookup(identity);
  if (saved.status !== 'saved') throw new Error('No saved report.');
  const next = await storage.save({
    runId: 'synthetic-newer-run',
    context: saved.context,
    result: { status: 'completed', report: saved.report },
    lineage: saved.lineage,
    mode: { kind: 'revise', expectedRunId: report.runId },
  });
  expect(next.status).toBe('saved');
};

/** What happens to the report, with what the source screen then shows. */
const events: Record<string, readonly [Event, string]> = {
  'replaced by another run': [replace, 'changed'],
  'replaced by another revision': [
    async () =>
      (await secure.openLocalAgentMemoryDatabase()).execute(
        'UPDATE daily_report_heads SET revision = revision + 1',
      ),
    'changed',
  ],
  removed: [
    async (_, { report }) =>
      (await secure.openLocalAgentMemoryDatabase()).transaction(async tx =>
        deleteDailyVersions(
          tx,
          await dailyVersionsDeletedWith(tx, report.runId),
        ),
      ),
    'missing',
  ],
  // None of these can tell what became of the report, so none says it.
  'replaced, and then not readable': [
    async (f, running) => {
      await replace(f, running);
      f.phone.failing = true;
    },
    'retry',
  ],
  'replaced, and the device locks during the check': [
    async (f, running) => {
      await replace(f, running);
      f.phone.lockAtRead = f.phone.reads + 1;
    },
    'retry',
  ],
  'replaced, and the data owner changes': [
    async (f, running) => {
      await replace(f, running);
      jest
        .mocked(secure.isCurrentLocalAgentMemoryDatabase)
        .mockReturnValue(false);
    },
    'retry',
  ],
};

/** Lists the links, presses one, and lets the event happen at that check. */
const pressDuring = (
  row: keyof typeof rows,
  place: keyof typeof places,
  event: Event,
  shows: unknown,
  selected: Parameters<typeof withLockedDailyReport>[1] = 'on-device',
  provider?: DailyReportSeed['provider'],
) =>
  withLockedDailyReport(
    'photo and meal',
    selected,
    async f => {
      const running = await f.app();
      const happened = jest.fn(event);
      const lookup = running.dailyReport!.lookup;
      const readSource: typeof running.readSource = (...request) => {
        let checks = 0;
        jest
          .spyOn(running.dailyReport!, 'lookup')
          .mockImplementation(async (...asked) => {
            checks += 1;
            if (checks === places[place]) await happened(f, running);
            return lookup(...asked);
          });
        return running.readSource(...request);
      };
      const links = dailyMealLinks({ ...running, readSource }, f.identity);
      const view = await links.render();
      await links.list();
      expect(await links.press(rows[row][0])).toEqual(shows);
      if (shows === 'changed')
        expect(screen.getByText(t('aiFeatures.source.changed'))).toBeTruthy();
      if (shows === 'retry')
        expect(
          screen.getByText(t('aiFeatures.source.unavailable')),
        ).toBeTruthy();
      await waitFor(() => expect(happened).toHaveBeenCalledTimes(1));
      expect(f.phone.lockAtRead).toBeUndefined();
      f.phone.failing = false;
      if (typeof shows === 'string') {
        // What the press said stays through leaving, a lock and the return.
        const shown = JSON.stringify(screen.toJSON());
        await f.phone.comeBack();
        await f.phone.lock();
        await f.phone.unlock();
        expect(JSON.stringify(screen.toJSON())).toBe(shown);
      }
      if (places[place] > 2) {
        expect(screen.getByText('saved observation')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(
          screen.queryByTestId('ai-feature-source-conversation-photo'),
        ).toBeNull();
      }
      await view.unmount();
    },
    { provider },
  );

const each = (Object.keys(rows) as (keyof typeof rows)[]).flatMap(row =>
  (['before', 'after'] as const).map(place => [row, place] as const),
);

describe.each(each)('a %s link, %s its row is read', (row, place) => {
  test.each(Object.keys(events))('the report is %s', name => {
    const [event, shows] = events[name]!;
    return pressDuring(row, place, event, shows);
  });
  test('the report is unchanged', () =>
    pressDuring(row, place, async () => undefined, rows[row][1]));
});

test.each(['before the image', 'after the image'] as const)(
  'an open photo source keeps its saved text when the report is replaced %s is read',
  place => pressDuring('photo', place, replace, rows.photo[1]),
);

/** Every model that a person can select, as the one that wrote the report and
 * as the one selected now. */
test.each([
  ['apple', 'apple-on-device', 'on-device'],
  ['apple', 'apple-pcc', 'on-device'],
  ['openai-account', 'plan-model', 'cloud taking documents'],
  ['openai-api', 'api-model', 'cloud without documents'],
] as const)(
  'a replaced report says the same with every model: %s %s',
  (providerId, modelId, selected) =>
    pressDuring('meal', 'before', replace, 'changed', selected, {
      providerId,
      modelId,
    }),
);
