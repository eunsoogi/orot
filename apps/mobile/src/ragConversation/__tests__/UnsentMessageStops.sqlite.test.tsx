import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { act, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../i18n';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { allowReportConversationLease } from '../reportConversationSender';
import { photoTransport } from '../testSupport/earlierConversationFixture';
import {
  attachPhoto,
  input,
  notSent,
  photoReply,
  pressSend,
  preview,
  type,
  typed,
  unsentMessageScreen,
} from '../testSupport/unsentMessageScreen';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

const interrupted = t('ragConversation.photo.imageInterrupted');
const edited = 'Synthetic edited message';
let f: Awaited<ReturnType<typeof unsentMessageScreen>>;
afterEach(() => f.close());

const messageIsBack = async (reason: string, text = typed) => {
  expect(await screen.findByText(reason)).toBeTruthy();
  expect(input().props.value).toBe(text);
  expect(preview()).toBeTruthy();
  expect(f.draftsElsewhere()).toEqual([]);
};

test.each([
  ['a model that was used before', 'a'],
  ['a new model', 'c'],
])(
  'a photo message stopped after its transfer began returns with the reason: %s',
  async (_name, model) => {
    f = await unsentMessageScreen();
    const start = photoTransport(true, { holdNative: true });
    await attachPhoto();
    await type();
    await pressSend();
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    f.chooseModel(model);
    await f.synchronize();
    await messageIsBack(interrupted);
    // It may have left the phone, so "not sent" would not be true.
    expect(screen.queryByText(notSent)).toBeNull();
    expect(start).toHaveBeenCalledTimes(1);
  },
);

test.each([
  ['the same model', 'b'],
  ['a new model', 'c'],
])(
  'a new selection number while a photo message is prepared returns it: %s',
  async (_name, model) => {
    f = await unsentMessageScreen();
    const start = photoTransport();
    // Like the app's own grant: it ends when the Send is stopped.
    jest.mocked(ports.grant).mockImplementationOnce(
      (_selected, signal) =>
        new Promise(resolve => {
          signal.addEventListener('abort', () => resolve(null));
        }),
    );
    await attachPhoto();
    await type();
    await pressSend();
    await waitFor(() => expect(ports.grant).toHaveBeenCalledTimes(1));
    expect(input().props.value).toBe('');
    f.chooseModel(model);
    await f.changeRevision();
    await messageIsBack(notSent);
    expect(start).not.toHaveBeenCalled();
    await f.synchronize();
    await messageIsBack(notSent);
    await pressSend();
    expect(await screen.findByText(photoReply)).toBeTruthy();
    expect(start).toHaveBeenCalledTimes(1);
    expect(input().props.value).toBe('');
    expect(preview()).toBeNull();
    expect(screen.queryByText(notSent)).toBeNull();
  },
);

test('a photo without text takes the notice of an earlier Send away', async () => {
  f = await unsentMessageScreen();
  const start = photoTransport();
  await attachPhoto();
  f.chooseModel('c');
  f.failModel();
  await f.synchronize();
  await pressSend();
  await messageIsBack(notSent, '');
  // The screen confirms the model itself; the notice stays until a Send.
  f.restoreModel();
  await f.synchronize();
  await messageIsBack(notSent, '');
  await pressSend();
  expect(await screen.findByText(photoReply)).toBeTruthy();
  expect(start).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(notSent)).toBeNull();
});

test.each([false, true])(
  'text edited while a check fails stays, and the notice appears (photo: %s)',
  async photo => {
    f = await unsentMessageScreen();
    const start = photoTransport();
    if (photo) await attachPhoto();
    await type();
    f.failModel();
    await f.synchronize();
    let fail!: (error: Error) => void;
    f.resolveModel.mockImplementationOnce(
      () => new Promise((_resolve, reject) => (fail = reject)),
    );
    await pressSend();
    expect(f.session().preparingSend).toBe(true);
    await type(edited);
    expect(screen.queryByText(notSent)).toBeNull();
    await act(async () => fail(new Error('Synthetic lookup failure')));
    expect(await screen.findByText(notSent)).toBeTruthy();
    expect(input().props.value).toBe(edited);
    expect(Boolean(preview())).toBe(photo);
    expect(f.send).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  },
);

test.each([
  ['', false],
  ['', true],
  ['Returned caption', false],
] as const)(
  'a finished photo failure stays with its own conversation (caption %j, dismissed %s)',
  async (caption, dismissed) => {
    f = await unsentMessageScreen();
    const reason = t('ragConversation.photo.imageReplyNotSaved');
    const earlierDraft = 'Already written in the earlier conversation';
    await act(() => {
      f.store.setDraft(f.earlier, earlierDraft);
      f.store.restoreDraft(f.current, caption);
      f.store.refuseSend(f.current, reason, 'acceptedPhotoFailure');
      if (dismissed) f.store.dismissError(f.current);
    });
    expect(screen.getByText(reason)).toBeTruthy();

    await act(async () => {
      await f.store.select(f.earlier);
    });
    expect(f.activeId()).toBe(f.earlier);
    expect(f.session()).toMatchObject({
      draft: caption ? earlierDraft + '\n' + caption : earlierDraft,
      error: '',
    });
    expect(screen.queryByText(reason)).toBeNull();
    expect(f.session(f.current)).toMatchObject({
      error: reason,
      errorSurface: dismissed ? 'acceptedPhotoNotice' : 'acceptedPhotoFailure',
    });
  },
);

test('removing a returned photo keeps the notice locally without moving it to another draft', async () => {
  f = await unsentMessageScreen();
  const reason = t('ragConversation.photo.imageInterrupted');
  const earlierDraft = 'Already written in the earlier conversation';
  await attachPhoto();
  await act(() => {
    f.store.setDraft(f.earlier, earlierDraft);
    f.store.refuseSend(f.current, reason, 'acceptedPhotoFailure');
    f.store.directPhotoDrafts.clear(f.current);
  });
  expect(screen.getByText(reason)).toBeTruthy();

  await act(async () => {
    await f.store.select(f.earlier);
  });
  expect(f.activeId()).toBe(f.earlier);
  expect(f.session()).toMatchObject({ draft: earlierDraft, error: '' });
  expect(screen.queryByText(reason)).toBeNull();
  expect(f.session(f.current)).toMatchObject({
    error: reason,
    errorSurface: 'acceptedPhotoFailure',
  });
});

test.each([false, true])(
  'empty preflight notice moves across conversations only with a held document (%s)',
  async hasDocument => {
    f = await unsentMessageScreen();
    const earlierDraft = 'Already written in the earlier conversation';
    await act(() => {
      f.store.setDraft(f.earlier, earlierDraft);
      if (hasDocument)
        f.store.directPhotoDrafts.documents.add({
          kind: 'file',
          draftKey: 'synthetic-key',
          receipt: { id: 'doc-1', mediaType: 'text/plain', byteCount: 4 },
        });
      f.store.refuseSend(f.current, notSent, 'composerPreflight');
    });
    expect(screen.getByText(notSent)).toBeTruthy();

    await act(async () => {
      await f.store.select(f.earlier);
    });
    expect(f.activeId()).toBe(f.earlier);
    expect(f.session()).toMatchObject({
      draft: earlierDraft,
      error: hasDocument ? notSent : '',
    });
    expect(Boolean(screen.queryByText(notSent))).toBe(hasDocument);
    if (!hasDocument)
      expect(f.session(f.current)).toMatchObject({
        error: notSent,
        errorSurface: 'composerPreflight',
      });
  },
);

test('a report that moves to another conversation shows no notice there', async () => {
  f = await unsentMessageScreen(undefined, (_storage, synthetic) => ({
    continuousReportSession: synthetic,
  }));
  f.chooseModel('c');
  const report = allowReportConversationLease(f.committing('unused'));
  await act(async () => {
    await f.store.sendOwnedPrompt(f.current, 'Synthetic report', report)
      .completion;
  });
  await waitFor(() => expect(f.activeId()).not.toBe(f.current));
  expect(f.session().error).toBeFalsy();
  expect(f.session(f.current).error).toBeFalsy();
  expect(screen.queryByText(notSent)).toBeNull();
});
