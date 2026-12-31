import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  ownedPossibilityPhotoDisplay,
  possibilityPhotoDisplay,
} from '../../aiFeatures/integration/ownedPossibilityPhotoDisplay';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { lockedPhone } from '../../aiFeatures/integration/testSupport/lockedPhone';
import { openLockedSourceDatabase } from '../../aiFeatures/integration/testSupport/openLockedSourceDatabase';
import { ConversationPhotosUsed } from '../../diseaseHypotheses/ConversationPhotosUsed';
import { t } from '../../i18n';
import * as photos from '../../ragConversation/conversationStoredPhotoNativeModule';
import * as archiveDb from '../../storage/secureConversationArchiveDatabase';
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
jest.setTimeout(60_000);
afterEach(() => jest.restoreAllMocks());

const { signal } = new AbortController();
const button = 'disease-conversation-photo-open-0';
const unavailable = () =>
  screen.queryByText(t('aiFeatures.source.unavailable'));
const missing = () => screen.queryByText(t('aiFeatures.source.missing'));
const reports = ['records', 'overview', 'summary'] as const;
type Report = (typeof reports)[number];

async function seedReport(file: string, report: Report, model: string) {
  const f = await setup(file);
  const made = { providerId: model, modelId: model };
  await savePossibilityPhotoReport(
    f,
    report === 'records' ? 'records' : 'overview',
    made,
  );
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

async function openDisplay(
  database: ReturnType<typeof openLockedSourceDatabase>['database'],
  report: Report,
) {
  if (report !== 'summary')
    return (await openPossibilityPhotoReport(
      database,
      report,
      signal,
      () => true,
    ))!.archivedPossibilityPhotos!;
  const saved = await readSavedPossibilityDisplay(database, 'summary');
  if (!saved || !('analysis' in saved)) throw new Error('No saved report.');
  return possibilityPhotoDisplay(saved.analysis)!;
}

/** Non-lock SQLite attestation and archive failures on records, overview, and summary
 * possibility reports must return unavailable + retry (not missing or reject) across models. */
test.each(
  reports.flatMap(report =>
    (['on-device', 'cloud'] as const).map(model => [report, model] as const),
  ),
)(
  'a failed %s possibility report photo read shows unavailable with retry and recovers: %s',
  (report, model) =>
    withReopenableDatabase(async ({ filename, disconnect }) => {
      disconnect();
      jest
        .spyOn(photos, 'optionalConversationStoredPhotoModule')
        .mockReturnValue({
          read: async () => [syntheticDirectJPEG, syntheticDirectJPEG],
          save: jest.fn(),
          reconcile: jest.fn(),
        });
      await seedReport(filename, report, model);

      const phone = lockedPhone();
      const { database, close } = openLockedSourceDatabase(filename);
      try {
        const display = await openDisplay(database, report);
        const view = await render(
          <ConversationPhotosUsed archived={display} />,
        );
        await screen.findByTestId(button);

        // 1) Unlocked SQLite attestation failure (phone.failing = true) must resolve to unavailable.
        phone.failing = true;
        await expect(display.open(0, signal)).resolves.toEqual({
          status: 'unavailable',
        });
        await fireEvent.press(screen.getByTestId(button));
        await waitFor(() => expect(unavailable() ?? missing()).toBeTruthy());
        expect(unavailable()).toBeTruthy();
        expect(missing()).toBeNull();
        phone.failing = false;

        await fireEvent.press(screen.getByTestId('ai-feature-source-retry'));
        await screen.findByTestId('ai-feature-source-conversation-photo');
        const shown = JSON.stringify(screen.toJSON());
        await phone.lock();
        expect(JSON.stringify(screen.toJSON())).toBe(shown);
        await phone.unlock();
        expect(JSON.stringify(screen.toJSON())).toBe(shown);
        await fireEvent.press(
          screen.getByTestId('conversation-personal-source-close'),
        );

        // 2) Archive open failure also shows unavailable + retry and recovers.
        const spy = jest
          .spyOn(archiveDb, 'openLocalConversationArchiveDatabase')
          .mockRejectedValueOnce(new Error('SQLITE_BUSY'));
        await fireEvent.press(screen.getByTestId(button));
        await waitFor(() => expect(unavailable() ?? missing()).toBeTruthy());
        expect(unavailable()).toBeTruthy();
        expect(missing()).toBeNull();
        spy.mockRestore();
        await fireEvent.press(screen.getByTestId('ai-feature-source-retry'));
        await screen.findByTestId('ai-feature-source-conversation-photo');

        // 3) Real deletion still reports missing.
        await fireEvent.press(
          screen.getByTestId('conversation-personal-source-close'),
        );
        await act(async () => {
          await database.execute(
            'INSERT INTO conversation_deleted_artifacts VALUES (?)',
            [possibilityPhotoReply],
          );
        });
        expect((await display.open(0, signal)).status).toBe('missing');
        await view.unmount();
      } finally {
        close();
        phone.restore();
      }
    }),
);

/** Aborted signal or retired owner in inspect must return unavailable; only missing index is missing. */
test('possibility photo inspect returns unavailable on abort or lost owner and missing for out-of-bounds index', async () => {
  let owned = true;
  const display = ownedPossibilityPhotoDisplay(possibilityPhotoSources.photos, {
    current: () => owned,
    readAttestation: async () => possibilityPhotoSources,
  });
  const aborted = new AbortController();
  aborted.abort();
  await expect(display.inspect(0, aborted.signal)).resolves.toEqual({
    status: 'unavailable',
  });
  owned = false;
  await expect(display.inspect(0, signal)).resolves.toEqual({
    status: 'unavailable',
  });
  await expect(display.inspect(99, signal)).resolves.toEqual({
    status: 'missing',
  });
});
