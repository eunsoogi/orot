import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import { act, screen, waitFor } from '@testing-library/react-native';
import {
  attachDocument,
  chip,
  documentKinds,
  fileModel,
  mockSourceReady,
  sentDocument,
} from '../testSupport/composerDocumentChoices';
import { conversationSelectedFilePorts } from '../conversationSelectedFileAuthorization';
import { composerDocumentScreen } from '../testSupport/composerDocumentScreen';
import {
  input,
  pressSend,
  type,
  typed,
} from '../testSupport/unsentMessageScreen';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);
let f: Awaited<ReturnType<typeof composerDocumentScreen>>;
let app: typeof f.app;
const open = async (...models: Parameters<typeof composerDocumentScreen>) => {
  f = await composerDocumentScreen(...models);
  ({ app } = f);
};
afterEach(() => f.dispose());
const change = (model: string) => f.change(model);
const stored = () => Promise.all([f.earlier, f.current].map(f.stored));

describe.each(documentKinds)('a chosen %s', kind => {
  const expectWaiting = () => {
    expect(chip(kind)).toBeTruthy();
    expect(input().props.value).toBe(typed);
    expect(f.draftsElsewhere()).toEqual([]);
  };

  test.each([
    [['on-device', 'external', 'on-device']],
    [['external', 'on-device', 'external']],
    [['on-device', 'external', 'third']],
  ] as const)(
    'stays in the composer when the model changes, and the next Send takes it along: %j',
    async ([earlier, current, next]) => {
      await open([earlier, current]);
      await attachDocument(kind);
      await type();
      const before = await stored();
      await change(next);
      expect(f.activeId()).not.toBe(f.current);
      expectWaiting();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(f.send).not.toHaveBeenCalled();
      expect(await stored()).toEqual(before);

      // Storing an answer to a file needs the real sender, so this one is shown.
      if (kind === 'file')
        f.send.mockResolvedValueOnce({
          status: 'answer',
          answer: 'Synthetic file answer',
          citations: [],
        });
      await pressSend();
      await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
      const [question, , , observer] = f.send.mock.calls[0]!;
      expect(question).toBe(typed);
      expect(sentDocument(kind, observer)).toBeTruthy();
      await waitFor(() => expect(chip(kind)).toBeNull());
      expect(input().props.value).toBe('');
    },
  );

  test('stays with its text after a Send that the new model cannot start', async () => {
    await open(['on-device', 'external']);
    await attachDocument(kind);
    await type();
    await change('third');
    // What refuses: the consent for a file, the last source check for the rest.
    if (kind === 'file')
      jest
        .mocked(conversationSelectedFilePorts.authorization)
        .mockResolvedValueOnce(null);
    else mockSourceReady.mockResolvedValueOnce(false);
    await pressSend();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expectWaiting();
    expect(f.send).not.toHaveBeenCalled();

    await pressSend();
    await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    expect(sentDocument(kind, f.send.mock.calls[0]![3])).toBeTruthy();
  });

  test('stays while the app is left, locked and opened again', async () => {
    await open(['on-device', 'external']);
    await attachDocument(kind);
    await type();
    await change('third');
    const card = chip(kind);
    const step = async (foreground: boolean, move: () => void) => {
      f.setForeground(foreground);
      await act(async () => move());
      await screen.rerender(f.renderScreen());
      expectWaiting();
      expect(chip(kind)).toBe(card);
    };
    await step(false, () => app.phase('inactive'));
    await step(true, () => app.phase('active'));
    await step(false, () => app.phase('background'));
    await step(false, () => app.loseProtection());
    await step(false, () => app.phase('active'));
    await step(true, () => app.regainProtection());
    expect(f.send).not.toHaveBeenCalled();
    await pressSend();
    await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    expect(sentDocument(kind, f.send.mock.calls[0]![3])).toBeTruthy();
  });

  test('comes back or is named when the model changes during its Send', async () => {
    await open(['on-device', 'external']);
    fileModel('external');
    f.send.mockImplementationOnce(
      (_question, _history, signal) =>
        new Promise(resolve =>
          signal!.addEventListener('abort', () =>
            resolve({ status: 'failure', kind: 'cancelled' }),
          ),
        ),
    );
    await attachDocument(kind);
    await type();
    await pressSend();
    await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    await change('third');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(input().props.value).toBe(typed);
    // The bytes of a file are read once, so its loss is told instead.
    if (kind === 'file') {
      expect(chip(kind)).toBeNull();
      expect(screen.getByRole('alert')).toHaveTextContent(
        /선택한 파일에 접근할 수 없어요/,
      );
    } else expectWaiting();
  });
});

test.each(['deleted', 'cleared'])(
  'a file in a %s conversation does not move on',
  async how => {
    await open(['on-device', 'external']);
    await attachDocument('file');
    await type();
    await act(async () => {
      if (how === 'deleted') await f.store.remove(f.current);
      else f.store.invalidateAll();
    });
    expect(f.activeId()).not.toBe(f.current);
    expect(chip('file')).toBeNull();
    expect(input().props.value).toBe('');
    expect(f.store.directPhotoDrafts.documents.all()).toEqual([]);
  },
);
