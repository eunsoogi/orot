import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  attachDocument,
  chip,
  fileModel,
} from '../testSupport/composerDocumentChoices';
import { t } from '../../i18n';
import {
  consumeVerifiedConversationFile,
  consumeVerifiedLocalFileText,
} from '../conversationFileNativeModule';
import { syntheticFileRead } from '../testSupport/approveSyntheticFile';
import { composerDocumentScreen } from '../testSupport/composerDocumentScreen';
import {
  input,
  pressSend,
  type,
  typed,
} from '../testSupport/unsentMessageScreen';

jest.mock('react-native-keychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);
let f: Awaited<ReturnType<typeof composerDocumentScreen>>;
beforeEach(async () => {
  f = await composerDocumentScreen(['on-device', 'external']);
});
afterEach(() => f.dispose());
const lostFile = /선택한 파일에 접근할 수 없어요/;

describe('a file whose Send ends after its single-use read', () => {
  /** Ends the running Send as the model does once it sees the abort. */
  let ended: () => void;
  const sendFile = async (text = typed) => {
    fileModel('external');
    f.send.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          ended = () => resolve({ status: 'failure', kind: 'cancelled' });
        }),
    );
    await attachDocument('file');
    if (text) await type(text);
    await pressSend();
    await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    expect(chip('file')).toBeNull();
  };
  const expectNoNotice = () => {
    expect(screen.queryByRole('alert')).toBeNull();
    for (const { error } of f.store.getSnapshot().sessions)
      expect(error).toBe('');
  };

  test.each(['deleted', 'cleared'])(
    'is not named in the conversation after a %s one',
    async how => {
      await sendFile();
      await act(async () => {
        if (how === 'deleted') await f.store.remove(f.current);
        else f.store.invalidateAll();
        ended();
      });
      expect(f.activeId()).not.toBe(f.current);
      expect(input().props.value).toBe('');
      expectNoNotice();
    },
  );

  test.each([typed, ''])(
    'is named only after the return to the app: "%s"',
    async text => {
      await sendFile(text);
      await f.leave(() => {
        f.app.phase('inactive');
        ended();
      });
      expectNoNotice();
      await f.back(() => f.app.phase('active'));
      expect(input().props.value).toBe(text);
      expect(screen.getByRole('alert')).toHaveTextContent(lostFile);
      expect(f.send).toHaveBeenCalledTimes(1);
    },
  );

  test('is sent once after the return when the app was left during that read', async () => {
    fileModel('external');
    f.send.mockResolvedValueOnce({
      status: 'answer',
      answer: 'Synthetic answer about the file',
      citations: [],
    });
    let finish = () => {};
    jest.mocked(consumeVerifiedConversationFile).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = () => resolve(syntheticFileRead);
        }),
    );
    await attachDocument('file');
    await type();
    await pressSend();
    await waitFor(() =>
      expect(consumeVerifiedConversationFile).toHaveBeenCalledTimes(1),
    );
    await f.leave(() => {
      f.app.phase('inactive');
      finish();
    });
    expect(f.send).not.toHaveBeenCalled();
    expectNoNotice();
    await f.back(() => f.app.phase('active'));
    await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    expect(f.send.mock.calls[0]![3]).toHaveProperty('selectedLocalFile');
    await screen.findByText('Synthetic answer about the file');
    expect(input().props.value).toBe('');
    expectNoNotice();
  });

  test.each(['refused', 'thrown', 'stopped by the system'])(
    'is named when no request went out: %s',
    async how => {
      fileModel('external');
      f.send.mockImplementationOnce(async () => {
        if (how === 'thrown') throw new Error('Synthetic failure');
        return {
          status: 'failure',
          kind: how === 'refused' ? 'consent_required' : 'cancelled',
        };
      });
      await attachDocument('file');
      await type();
      await pressSend();
      await screen.findByText(lostFile);
      expect(chip('file')).toBeNull();
      expect(input().props.value).toBe(typed);
      // The next Send is text only, and nothing pretends that a file is there.
      await pressSend();
      await waitFor(() => expect(f.send).toHaveBeenCalledTimes(2));
      expect(f.send.mock.calls[1]![3]).not.toHaveProperty('selectedLocalFile');
    },
  );

  test.each(
    (['on-device', 'external'] as const).flatMap(model =>
      (
        [
          ['unreadable', 'ragConversation.file.invalidContent'],
          ['size_exceeded', 'ragConversation.file.invalidSize'],
          ['unavailable', 'ragConversation.file.unavailable'],
          ['busy', 'ragConversation.file.localReaderBusy'],
        ] as const
      ).map(([status, reason]) => [model, status, reason] as const),
    ),
  )(
    'names only the file reason before any %s request: %s',
    async (model, status, reason) => {
      await f.change(model);
      const read =
        model === 'on-device'
          ? consumeVerifiedLocalFileText
          : consumeVerifiedConversationFile;
      const other =
        model === 'on-device'
          ? consumeVerifiedConversationFile
          : consumeVerifiedLocalFileText;
      jest.mocked(read).mockResolvedValueOnce({ status });
      await attachDocument('file');
      await type();
      await pressSend();
      // One notice about the file, which names the reason.
      await screen.findByText(t(reason));
      if (status !== 'unavailable')
        expect(screen.queryByText(lostFile)).toBeNull();
      expect(read).toHaveBeenCalledTimes(1);
      expect(other).not.toHaveBeenCalled();
      expect(f.send).not.toHaveBeenCalled();
      if (status === 'busy') expect(chip('file')).toBeTruthy();
      else expect(chip('file')).toBeNull();
      expect(input().props.value).toBe(typed);
      expect(screen.queryAllByText(t('ragConversation.unavailable'))).toEqual(
        [],
      );
      expect(f.session().error).toBe('');
      if (status === 'busy') return; // This read did not consume the file.
      // The next Send is text only, and nothing pretends that a file is there.
      await pressSend();
      await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
      expect(f.send.mock.calls[0]![3]).not.toHaveProperty('selectedLocalFile');
    },
  );

  test.each(['on-device', 'external'])(
    'a failed %s Send without a file keeps the general failure text',
    async model => {
      await f.change(model);
      f.send.mockResolvedValueOnce({ status: 'failure', kind: 'unavailable' });
      await type();
      await pressSend();
      expect(
        await screen.findAllByText(t('ragConversation.unavailable')),
      ).not.toHaveLength(0);
      expect(f.send).toHaveBeenCalledTimes(1);
      expect(f.send.mock.calls[0]![3]).not.toHaveProperty('selectedLocalFile');
    },
  );

  test('is named when its screen is opened again', async () => {
    await sendFile();
    await cleanup();
    await act(async () => ended());
    await render(f.renderScreen());
    expect(input().props.value).toBe(typed);
    expect(screen.getByRole('alert')).toHaveTextContent(lostFile);
  });

  test('is named only after the unlock', async () => {
    await sendFile();
    await f.leave(() => {
      f.app.phase('background');
      f.app.loseProtection();
      ended();
    });
    await act(async () => f.app.phase('active'));
    expectNoNotice();
    await f.back(() => f.app.regainProtection());
    expect(input().props.value).toBe(typed);
    expect(screen.getByRole('alert')).toHaveTextContent(lostFile);
  });

  test('is not named after the return when its conversation was deleted', async () => {
    await sendFile();
    await f.leave(() => {
      f.app.phase('inactive');
      ended();
    });
    await act(async () => {
      await f.store.remove(f.current);
    });
    await f.back(() => f.app.phase('active'));
    expectNoNotice();
  });
});
