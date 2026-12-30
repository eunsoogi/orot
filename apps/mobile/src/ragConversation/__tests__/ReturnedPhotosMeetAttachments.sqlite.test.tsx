import { pairRows } from '../../../test-support/pairRows';
import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { t } from '../../i18n';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { appPhotoAuthority } from '../testSupport/appPhotoAuthority';
import {
  attachDocument,
  chip,
  documentKinds,
  fileModel,
  removeChip,
  sentDocument,
} from '../testSupport/composerDocumentChoices';
import { photoTransport } from '../testSupport/earlierConversationFixture';
import { mockDirectPhotoAppState } from '../testSupport/mockDirectPhotoAppState';
import {
  input,
  pressSend,
  type,
  typed,
  unsentMessageScreen,
} from '../testSupport/unsentMessageScreen';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../aiFeatures/integration/provider', () => ({
  ...jest.requireActual('../../aiFeatures/integration/provider'),
  resolveSelectedAiProvider: jest.fn(),
}));

const photos = (...tags: string[]) =>
  tags.map(tag => syntheticDirectJPEG.replace('AQAB', tag));
const returned = photos('AQAB', 'AgAC');
const picked = photos('AwAD', 'BAAE');
const limit = t('ragConversation.health.limit');
const next = {
  external: {
    providerId: 'chatgpt-plan:other:synthetic',
    modelId: 'synthetic',
  },
  'on-device': { providerId: apple.provider.id, modelId: apple.modelId },
};
const models = ['external', 'on-device'] as const;
const removePhotos = () =>
  screen.getAllByRole('button', { name: /첨부 사진 제거$/u });
const alert = () => screen.getByRole('alert');

let phone: ReturnType<typeof mockDirectPhotoAppState>;
let f: Awaited<ReturnType<typeof unsentMessageScreen>>;
const window = Dimensions.get('window');
afterEach(async () => {
  await cleanup();
  f.close();
  phone.restore();
  Dimensions.set({ window });
});

/** Two photos with text are answered, but the answer is not saved yet when the
 * model changes. `choose` fills the composer, then the save fails and the photo
 * message comes back to it. */
async function photosComeBack(
  model: (typeof models)[number],
  choose: () => Promise<void>,
) {
  phone = mockDirectPhotoAppState();
  let failWrite: (() => void) | undefined;
  f = await unsentMessageScreen(undefined, storage => ({
    writeDirectPhotoReply: jest
      .fn(storage.writeDirectPhotoReply)
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failWrite = () => reject(new Error('Synthetic storage failure'));
          }),
      ),
  }));
  const first = photoTransport(true, { modelId: 'gpt-6.2-sol' });
  const app = await appPhotoAuthority((await ports.authorization())!.selected);
  const drafts = () => f.store.directPhotoDrafts.read(f.activeId());
  await act(async () =>
    f.store.directPhotoDrafts.replace(f.activeId(), returned),
  );
  await type();
  await pressSend();
  await waitFor(() => expect(failWrite).toBeTruthy());
  f.chooseModel(model);
  await act(() => app.save(next[model]));
  await f.changeRevision();
  await f.synchronize();
  expect(f.activeId()).not.toBe(f.current);
  await choose();
  const stored = () => Promise.all([f.earlier, f.current].map(f.stored));
  const before = await stored();
  await act(async () => failWrite!());
  await waitFor(() => expect(input().props.value).toBe(typed));
  expect(await stored()).toEqual(before);
  // The reason that came back with the photos is shown first, as before.
  expect(alert()).toBeTruthy();
  expect(screen.queryByText(limit)).toBeNull();
  expect(first).toHaveBeenCalledTimes(1);
  // The next photo Send has its own synthetic transport.
  const start = photoTransport();
  fileModel(model);
  return { drafts, start };
}

async function expectRefused(start: jest.Mock) {
  await pressSend();
  expect(alert()).toHaveTextContent(limit);
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(input().props.value).toBe(typed);
  expect(f.send).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
}

describe.each(models)('after a change to an %s model', model => {
  test.each(
    pairRows(documentKinds, models)
      .filter(([, own]) => own === model)
      .map(([kind]) => kind),
  )(
    'a chosen %s and two returned photos both stay, and what is left after a removal is sent',
    async kind => {
      const { drafts, start } = await photosComeBack(model, () =>
        attachDocument(kind),
      );
      expect(chip(kind)).toBeTruthy();
      expect(drafts()).toEqual(returned);
      await expectRefused(start);
      expect(chip(kind)).toBeTruthy();
      expect(drafts()).toEqual(returned);

      // One photo less is still a photo and a document.
      await fireEvent.press(
        screen.getByRole('button', { name: '2장 중 1번째 첨부 사진 제거' }),
      );
      expect(drafts()).toEqual([returned[1]]);
      await expectRefused(start);
      await fireEvent.press(
        screen.getByRole('button', { name: '첨부 사진 제거' }),
      );
      expect(screen.queryByRole('alert')).toBeNull();
      await pressSend();
      await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
      expect(f.send.mock.calls[0]![0]).toBe(typed);
      expect(sentDocument(kind, f.send.mock.calls[0]![3])).toBeTruthy();
      expect(start).not.toHaveBeenCalled();
    },
  );

  test('the returned photos go when the chosen file is removed', async () => {
    const { start } = await photosComeBack(model, () => attachDocument('file'));
    await expectRefused(start);
    await fireEvent.press(removeChip('file'));
    expect(screen.queryByRole('alert')).toBeNull();
    await pressSend();
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0]![2].directPhoto).toMatchObject({
      text: typed,
      jpegBase64s: returned,
    });
    expect(f.send).not.toHaveBeenCalled();
  });

  test('two chosen photos stay before two returned ones, and three of them are sent', async () => {
    const { drafts, start } = await photosComeBack(model, () =>
      act(async () => {
        f.store.directPhotoDrafts.replace(f.activeId(), picked);
      }),
    );
    expect(drafts()).toEqual([...picked, ...returned]);
    expect(
      removePhotos().map(button => button.props.accessibilityLabel),
    ).toEqual([
      '4장 중 1번째 첨부 사진 제거',
      '4장 중 2번째 첨부 사진 제거',
      '4장 중 3번째 첨부 사진 제거',
      '4장 중 4번째 첨부 사진 제거',
    ]);
    await expectRefused(start);
    expect(drafts()).toEqual([...picked, ...returned]);
    await fireEvent.press(
      screen.getByRole('button', { name: '4장 중 3번째 첨부 사진 제거' }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    await pressSend();
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0]![2].directPhoto).toMatchObject({
      text: typed,
      jpegBase64s: [...picked, returned[1]],
    });
  });
});

test.each([
  { width: 320, height: 568, fontScale: 1 },
  { width: 375, height: 667, fontScale: 2 },
  { width: 420, height: 260, fontScale: 1 },
])(
  'a small window shows a document and photos with their own removal: %j',
  async size => {
    const { start } = await photosComeBack('external', async () => {
      await attachDocument('health');
      await act(async () => {
        Dimensions.set({ window: { ...window, ...size } });
      });
    });
    await expectRefused(start);
    const tray = within(screen.getByTestId('conversation-photo-tray'));
    const names = tray
      .getAllByRole('button')
      .map(button => button.props.accessibilityLabel)
      .filter(
        name => !name?.endsWith(t('ragConversation.photo.openFullScreen')),
      );
    expect(names).toEqual([
      expect.stringMatching(/건강 기록 1개/),
      '2장 중 1번째 첨부 사진 제거',
      '2장 중 2번째 첨부 사진 제거',
    ]);
    // The row scrolls sideways, so nothing in it is cut off for good.
    expect(screen.getByTestId('conversation-photo-tray')).toHaveProp(
      'horizontal',
      true,
    );
    for (const button of [removeChip('health'), ...removePhotos()]) {
      expect(button).toBeEnabled();
      expect(button).toHaveStyle({ width: 44, height: 44 });
    }
  },
);
