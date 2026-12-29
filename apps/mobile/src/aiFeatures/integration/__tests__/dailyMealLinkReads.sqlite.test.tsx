import '../../../../test-support/mocks/safeArea';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as secure from '../../../storage/secureDatabase';
import { calendarFixture } from '../testSupport/dailyReportCalendarTestFixture';
import {
  dailyMealLinks,
  lunchEdits,
  uneditedLunch,
} from '../testSupport/dailyMealLinks';
import {
  expectLockedPress,
  expectOpenSourceStays,
} from '../testSupport/expectLockedPress';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import { dailyMealFormats } from '../testSupport/lockedDailySources';
import { shownLines, shownSource } from '../testSupport/shownSource';
import {
  editStoredMeal,
  failKeptMealRead,
  keptMealReads,
  type KeptMealRead,
} from '../testSupport/visitMealChanges';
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

const { signal } = new AbortController();
const lunch = 'Synthetic lunch';
const photo = 'Synthetic photo: saved observation';
const slot = lunchEdits.slot!;
const editSlot = async () =>
  editStoredMeal(
    await secure.openLocalAgentMemoryDatabase(),
    slot.patch,
    'lunch',
  );

test.each(
  dailyMealFormats.flatMap(format =>
    (Object.keys(keptMealReads) as KeptMealRead[]).map(
      read => [format, read] as const,
    ),
  ),
)(
  'an edited meal kept as %s is unavailable, never missing or left out, after a failed read of %s',
  (format, read) =>
    withLockedDailyReport(
      'photo and meal',
      'on-device',
      async ({ identity, app }) => {
        const links = dailyMealLinks(await app(), identity);
        await editSlot();
        const view = await links.render();
        let repair = failKeptMealRead(read);
        try {
          expect(await links.list()).toBe('unavailable');
          repair();
          expect(await links.list()).toContain(links.names(lunch)[0]);
          repair = failKeptMealRead(read);
          expect(await links.press(lunch)).toBe('retry');
          repair();
          await fireEvent.press(screen.getByTestId('ai-feature-source-retry'));
          await waitFor(() => expect(shownSource()).toBe('content'));
          expect(shownLines()).toEqual(slot.lines);
        } finally {
          repair();
        }
        await view.unmount();
      },
      { meals: format },
    ),
);

test.each(dailyMealFormats)(
  'a meal kept as %s whose local date does not match is unavailable',
  format =>
    withLockedDailyReport(
      'photo and meal',
      'on-device',
      async ({ identity, app }) => {
        const links = dailyMealLinks(await app(), identity);
        const database = await secure.openLocalAgentMemoryDatabase();
        const shown = await links.render();
        await links.list();
        await database.execute(
          "UPDATE meal_entries SET local_date = '2034-12-30' WHERE id = 'lunch'",
        );
        expect(await links.press(lunch)).toBe('retry');
        await shown.unmount();
        const again = await links.render();
        expect(await links.list()).toBe('unavailable');
        await again.unmount();
      },
      { meals: format },
    ),
);

/** Every model that a person can select, as the one that wrote the report and
 * as the one selected now. */
test.each([
  ['apple', 'apple-on-device', 'on-device'],
  ['apple', 'apple-pcc', 'on-device'],
  ['openai-account', 'plan-model', 'cloud taking documents'],
  ['openai-api', 'api-model', 'cloud without documents'],
] as const)(
  'an edited meal opens the same way with every model: %s %s',
  (providerId, modelId, selected) =>
    withLockedDailyReport(
      'photo and meal',
      selected,
      async ({ identity, app }) => {
        const links = dailyMealLinks(await app(), identity);
        await editSlot();
        const view = await links.render();
        expect(await links.list()).toEqual(
          links.names(photo, lunch, 'Synthetic dinner'),
        );
        expect(await links.press(lunch)).toEqual(slot.lines);
        await view.unmount();
      },
      { meals: 'dated nutrition', provider: { providerId, modelId } },
    ),
);

test('an edited meal and its links stay shown through a lock and a return', () =>
  withLockedDailyReport(
    'photo and meal',
    'on-device',
    async ({ phone, identity, app }) => {
      const running = await app();
      const links = dailyMealLinks(running, identity);
      await editSlot();
      const view = await links.render();
      await links.list();
      expect(await links.press(lunch)).toEqual(slot.lines);
      const shown = JSON.stringify(screen.toJSON());
      await phone.comeBack();
      expect(JSON.stringify(screen.toJSON())).toBe(shown);
      await phone.lock();
      expect(JSON.stringify(screen.toJSON())).toBe(shown);
      await phone.unlock();
      expect(JSON.stringify(screen.toJSON())).toBe(shown);
      await view.unmount();

      const found = await running.dailyReportSources!(
        identity,
        running.report.runId,
        running.report.revision,
        signal,
        'saved-source',
      );
      if (found.status !== 'current') throw new Error('No sources.');
      const source = (
        <EvidenceSourceDetailScreen
          sheet
          // The record, the photo, the lunch and the dinner.
          reference={found.sources[2]!}
          readSource={running.readSource}
          onBack={jest.fn()}
        />
      );
      await expectOpenSourceStays(phone, source);
      await expectLockedPress(phone, source);
    },
    { meals: 'dated nutrition' },
  ));

test('a meal that no one edited opens beside an edited one', () =>
  withLockedDailyReport(
    'photo and meal',
    'on-device',
    async ({ identity, app }) => {
      const links = dailyMealLinks(await app(), identity);
      await editStoredMeal(
        await secure.openLocalAgentMemoryDatabase(),
        slot.patch,
        'dinner',
      );
      const view = await links.render();
      await links.list();
      expect(await links.press(lunch)).toEqual(uneditedLunch);
      await view.unmount();
    },
    { meals: 'dated nutrition' },
  ));
