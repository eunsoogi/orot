import '../../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import * as photos from '../../../ragConversation/conversationStoredPhotoNativeModule';
import * as archiveDb from '../../../storage/secureConversationArchiveDatabase';
import * as secure from '../../../storage/secureDatabase';
import { t } from '../../../i18n';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import { syntheticDirectJPEG } from '../testSupport/directPhotoSendFixture';
import { expectOpenSourceStays } from '../testSupport/expectLockedPress';
import { lockedPhone } from '../testSupport/lockedPhone';
import { startSourceReaders } from '../testSupport/lockedSourceReaders';
import { seedVisitSources } from '../testSupport/lockedVisitSources';
import { syntheticFileModel } from '../testSupport/selectedFileTurnModels';
import { pairRows } from '../../../../test-support/pairRows';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
  readIsolatedOverview: {},
}));

jest.setTimeout(60_000);
const models = ['on-device', 'cloud without documents'] as const;
const unavailable = () =>
  screen.queryByText(t('aiFeatures.source.unavailable'));
const opened = () => screen.queryByTestId('ai-feature-source-content');

afterEach(() => jest.restoreAllMocks());

/** Verify non-lock read failures show unavailable + retry, never missing/changed,
 * and recover on both retry and fresh press across on-device and cloud models. */
test.each(pairRows(['photo', 'meal'] as const, models))(
  'a failed %s read on a visit question shows unavailable with retry and recovers: %s',
  (kind, modelKind) =>
    withReopenableDatabase(async ({ filename, disconnect }) => {
      disconnect();
      jest
        .spyOn(photos, 'optionalConversationStoredPhotoModule')
        .mockReturnValue({
          read: async () => [syntheticDirectJPEG],
          save: jest.fn(),
          reconcile: jest.fn(),
        });
      const model = syntheticFileModel(modelKind, {});
      await seedVisitSources(filename, {
        providerId: model.provider.id,
        modelId: model.modelId,
      });
      const phone = lockedPhone();
      const app = startSourceReaders(filename);
      try {
        const reference = await app.cited(kind);
        const isPhoto = kind === 'photo';
        const element = (
          <EvidenceSourceDetailScreen
            reference={reference}
            readSource={app.readSource}
            onBack={jest.fn()}
          />
        );
        const failOnce = (atCall: number) => {
          let calls = 0;
          if (isPhoto) {
            const spy = jest.spyOn(
              archiveDb,
              'openLocalConversationArchiveDatabase',
            );
            const orig = spy.getMockImplementation();
            spy.mockImplementation(async () => {
              calls += 1;
              if (calls === atCall) throw new Error('SQLITE_BUSY');
              return orig ? orig() : secure.openLocalAgentMemoryDatabase();
            });
            return () => spy.mockRestore();
          }
          const mock = jest.mocked(secure.openLocalAgentMemoryDatabase);
          const orig = mock.getMockImplementation();
          mock.mockImplementation(async () => {
            calls += 1;
            if (calls === atCall) throw new Error('SQLITE_BUSY');
            return orig!();
          });
          return () => mock.mockImplementation(orig);
        };

        // Test both 1st-read failure (missing bug) and 2nd-check validate failure (changed bug).
        // A pressed meal is one read, with no check after it.
        for (const atCall of isPhoto ? [1, 2] : [1]) {
          const restore = failOnce(atCall);
          const view = await render(element);
          await waitFor(() =>
            expect(
              unavailable() ??
                screen.queryByTestId('ai-feature-source-missing') ??
                screen.queryByTestId('ai-feature-source-changed'),
            ).toBeTruthy(),
          );
          expect(unavailable()).toBeTruthy();
          expect(screen.queryByTestId('ai-feature-source-missing')).toBeNull();
          expect(screen.queryByTestId('ai-feature-source-changed')).toBeNull();
          restore();

          await fireEvent.press(screen.getByTestId('ai-feature-source-retry'));
          await waitFor(() => expect(opened()).toBeTruthy());
          if (isPhoto)
            await screen.findByTestId('ai-feature-source-conversation-photo');
          await view.unmount();

          // A fresh press also opens and retains its display across lock/unlock.
          await expectOpenSourceStays(phone, element, isPhoto);
        }
        expect(model.requests).toHaveLength(0);
      } finally {
        app.close();
        phone.restore();
      }
    }),
);

test.each(['photo', 'meal'] as const)(
  'a truly deleted %s on a visit question still shows missing',
  kind =>
    withReopenableDatabase(async ({ filename, disconnect }) => {
      disconnect();
      const model = syntheticFileModel('on-device', {});
      await seedVisitSources(filename, {
        providerId: model.provider.id,
        modelId: model.modelId,
      });
      const phone = lockedPhone();
      const app = startSourceReaders(filename);
      try {
        const reference = await app.cited(kind);
        const db = await secure.openLocalAgentMemoryDatabase();
        if (kind === 'photo')
          await db.execute(
            'INSERT INTO conversation_deleted_artifacts SELECT id FROM conversation_direct_photo_replies',
          );
        else await db.execute('DELETE FROM meal_entries');

        const view = await render(
          <EvidenceSourceDetailScreen
            reference={reference}
            readSource={app.readSource}
            onBack={jest.fn()}
          />,
        );
        await waitFor(() =>
          expect(
            screen.queryByTestId('ai-feature-source-missing'),
          ).toBeTruthy(),
        );
        expect(unavailable()).toBeNull();
        await view.unmount();
      } finally {
        app.close();
        phone.restore();
      }
    }),
);
