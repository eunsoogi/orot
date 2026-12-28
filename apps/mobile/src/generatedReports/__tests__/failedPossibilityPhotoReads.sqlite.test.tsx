import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { lockedPhone } from '../../aiFeatures/integration/testSupport/lockedPhone';
import { openLockedSourceDatabase } from '../../aiFeatures/integration/testSupport/openLockedSourceDatabase';
import { ConversationPhotosUsed } from '../../diseaseHypotheses/ConversationPhotosUsed';
import { t } from '../../i18n';
import * as photos from '../../ragConversation/conversationStoredPhotoNativeModule';
import * as archiveDb from '../../storage/secureConversationArchiveDatabase';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  openPossibilityPhotoReport,
  possibilityPhotoReply,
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

/** Non-lock archive failure when opening a saved possibility report photo must show
 * unavailable + retry (not missing) and recover on retry/re-press across models. */
test.each(['on-device', 'cloud'] as const)(
  'a failed photo read on a possibility report shows unavailable with retry and recovers: %s',
  model =>
    withReopenableDatabase(async ({ filename, disconnect }) => {
      disconnect();
      jest
        .spyOn(photos, 'optionalConversationStoredPhotoModule')
        .mockReturnValue({
          read: async () => [syntheticDirectJPEG, syntheticDirectJPEG],
          save: jest.fn(),
          reconcile: jest.fn(),
        });
      const f = await setup(filename);
      await savePossibilityPhotoReport(f, 'overview', {
        providerId: model,
        modelId: model,
      });
      f.close();

      const phone = lockedPhone();
      const { database, close } = openLockedSourceDatabase(filename);
      try {
        const display = (await openPossibilityPhotoReport(
          database,
          'overview',
          signal,
          () => true,
        ))!.archivedPossibilityPhotos!;
        const view = await render(
          <ConversationPhotosUsed archived={display} />,
        );
        await screen.findByTestId(button);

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
        const shown = JSON.stringify(screen.toJSON());
        await phone.lock();
        expect(JSON.stringify(screen.toJSON())).toBe(shown);
        await phone.unlock();
        expect(JSON.stringify(screen.toJSON())).toBe(shown);

        // Real deletion still reports missing.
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
