import '../../../test-support/mocks/safeArea';
import { pairRows } from '../../../test-support/pairRows';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { possibilityPhotoDisplay } from '../../aiFeatures/integration/ownedPossibilityPhotoDisplay';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { lockedPhone } from '../../aiFeatures/integration/testSupport/lockedPhone';
import { openLockedSourceDatabase } from '../../aiFeatures/integration/testSupport/openLockedSourceDatabase';
import { ConversationPhotosUsed } from '../../diseaseHypotheses/ConversationPhotosUsed';
import { t } from '../../i18n';
import * as photos from '../../ragConversation/conversationStoredPhotoNativeModule';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { readSavedPossibilityDisplay } from '../savedPossibilityDisplay';
import {
  openPossibilityPhotoReport,
  possibilityPhotoReply,
  possibilityPhotoSources,
  savePossibilityPhotoReport,
} from '../testSupport/savedPossibilityPhotoReport';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
  readIsolatedOverview: {},
}));
// Each case opens the app over a real database twice.
jest.setTimeout(60_000);
afterEach(() => jest.restoreAllMocks());

const reports = [
  'summary',
  'records',
  'records until a write',
  'overview',
] as const;
type Report = (typeof reports)[number];
const origin = (report: Report) =>
  report.startsWith('records') ? 'records' : 'overview';
const { signal } = new AbortController();

async function seed(file: string, report: Report, model: string) {
  const f = await setup(file);
  const made = { providerId: model, modelId: model };
  await savePossibilityPhotoReport(f, origin(report), made);
  if (report === 'summary')
    await f.summaryStorage.append({
      ...f.saved,
      ...made,
      id: 'summary',
      sources: [f.personal],
      analysis: {
        hypotheses: [
          {
            title: '합성 분석',
            summary: '합성 내용을 검토했어요.',
            supportingEvidence: [f.personal.reference],
            contraryEvidence: [],
            uncertainty: '합성 한계',
            missingData: [],
          },
        ],
        conversationPhotos: possibilityPhotoSources.photos.map(
          ({ label }) => label,
        ),
        possibilityPhotoSources,
      },
    });
  f.close();
}

/** The photos that the saved report offers, as after a restart. */
async function offered(
  database: ReturnType<typeof openLockedSourceDatabase>['database'],
  report: Report,
) {
  if (report !== 'summary')
    return (await openPossibilityPhotoReport(
      database,
      origin(report),
      signal,
      () => true,
      undefined,
      report !== 'records until a write',
    ))!.archivedPossibilityPhotos!;
  const saved = await readSavedPossibilityDisplay(database, 'summary');
  if (!saved || !('analysis' in saved)) throw new Error('No saved report.');
  return possibilityPhotoDisplay(saved.analysis)!;
}

const withPhoto = (
  report: Report,
  model: string,
  run: (f: {
    phone: ReturnType<typeof lockedPhone>;
    display: Awaited<ReturnType<typeof offered>>;
    remove: () => Promise<unknown>;
  }) => Promise<void>,
) =>
  withReopenableDatabase(async ({ filename, disconnect }) => {
    disconnect();
    jest
      .spyOn(photos, 'optionalConversationStoredPhotoModule')
      .mockReturnValue({
        read: async () => [syntheticDirectJPEG, syntheticDirectJPEG],
        save: jest.fn(),
        reconcile: jest.fn(),
      });
    await seed(filename, report, model);
    const phone = lockedPhone();
    try {
      for (let restarts = 0; restarts < 2; restarts++) {
        const { database, close } = openLockedSourceDatabase(filename);
        try {
          await run({
            phone,
            display: await offered(database, report),
            remove: () =>
              database.execute(
                'INSERT INTO conversation_deleted_artifacts VALUES (?)',
                [possibilityPhotoReply],
              ),
          });
        } finally {
          close();
        }
      }
    } finally {
      phone.restore();
    }
  });

const button = 'disease-conversation-photo-open-0';
const press = async () => fireEvent.press(await screen.findByTestId(button));
const photo = () => screen.findByTestId('ai-feature-source-conversation-photo');
const unavailable = () =>
  screen.queryByText(t('aiFeatures.source.unavailable'));
const missing = () => screen.queryByText(t('aiFeatures.source.missing'));
const answered = () =>
  waitFor(() => expect(unavailable() ?? missing()).toBeTruthy());
const retry = () =>
  fireEvent.press(screen.getByTestId('ai-feature-source-retry'));
const close = () =>
  fireEvent.press(screen.getByTestId('conversation-personal-source-close'));
const tree = () => JSON.stringify(screen.toJSON());
const cases = pairRows(reports, ['on-device', 'cloud']);

test.each(cases)(
  'a photo of a %s possibility report opens after the unlock: %s',
  (report, model) =>
    withPhoto(report, model, async ({ phone, display }) => {
      const view = await render(<ConversationPhotosUsed archived={display} />);
      await press();
      await photo();
      const shown = tree();
      await phone.lock();
      expect(tree()).toBe(shown);
      await phone.unlock();
      expect(tree()).toBe(shown);
      await close();

      for (const refusing of [false, true])
        for (const during of [false, true]) {
          phone.refusing = refusing;
          if (!during) await phone.lock();
          phone.reads = 0;
          if (during) phone.lockAtRead = 1;
          await press();
          await answered();
          expect(missing()).toBeNull();
          if (during) expect(phone.lockAtRead).toBeUndefined();
          else expect(phone.reads).toBe(0);
          await phone.unlock();
          await retry();
          await photo();
          await close();
          await press();
          await photo();
          await close();
        }
      await view.unmount();
    }),
);

test.each(cases)(
  'a lock at any statement of the read does not say that a %s photo is missing: %s',
  (report, model) =>
    withPhoto(report, model, async ({ phone, display }) => {
      // The first read of a new app also prepares the tables.
      for (let opens = 0; opens < 2; opens++) {
        phone.reads = 0;
        expect((await display.open(0, signal)).status).toBe('available');
      }
      const statements = phone.reads;
      expect(statements).toBeGreaterThan(1);
      for (const refusing of [false, true]) {
        phone.refusing = refusing;
        for (let at = 1; at <= statements; at++) {
          phone.reads = 0;
          phone.lockAtRead = at;
          expect(await display.open(0, signal)).toEqual({
            status: 'unavailable',
          });
          expect(phone.lockAtRead).toBeUndefined();
          await phone.unlock();
        }
      }
      expect((await display.open(0, signal)).status).toBe('available');
    }),
);

// The deletion is a write, which ends the display of the other report.
const kept = reports.filter(report => report !== 'records until a write');
test.each(kept)('a deleted photo of a %s report stays missing', report =>
  withPhoto(report, 'on-device', async ({ phone, display, remove }) => {
    // After the restart the report offers no control for the deleted photo.
    if ((await display.inspect(0, signal)).status === 'missing') return;
    const view = await render(<ConversationPhotosUsed archived={display} />);
    await screen.findByTestId(button);
    await act(async () => {
      await remove();
    });
    await phone.lock();
    await press();
    await answered();
    expect(missing()).toBeNull();
    await phone.unlock();
    await retry();
    await waitFor(() => expect(missing()).toBeTruthy());
    await view.unmount();
  }),
);
