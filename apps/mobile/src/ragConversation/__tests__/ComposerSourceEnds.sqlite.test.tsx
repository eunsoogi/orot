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
import { Alert } from 'react-native';
import {
  attachDocument,
  chip,
  documentKinds,
  fileModel,
} from '../testSupport/composerDocumentChoices';
import { t } from '../../i18n';
import { consumeVerifiedConversationFile } from '../conversationFileNativeModule';
import { syntheticFileRead } from '../testSupport/approveSyntheticFile';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import { composerDocumentScreen } from '../testSupport/composerDocumentScreen';
import { openSource } from '../testSupport/openConversationReferencePicker';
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
const drafts = () => f.store.directPhotoDrafts;
const leave = async (move: () => void) => {
  f.setForeground(false);
  await act(async () => move());
};
const back = async (move: () => void) => {
  f.setForeground(true);
  await act(async () => move());
};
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
      await leave(() => {
        f.app.phase('inactive');
        ended();
      });
      expect(input().props.value).toBe(text);
      expectNoNotice();
      await back(() => f.app.phase('active'));
      expect(input().props.value).toBe(text);
      expect(screen.getByRole('alert')).toHaveTextContent(lostFile);
      expect(f.send).toHaveBeenCalledTimes(1);
    },
  );

  test('is named after the return when the app was left during that read', async () => {
    fileModel('external');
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
    await leave(() => {
      f.app.phase('inactive');
      finish();
    });
    expect(input().props.value).toBe(typed);
    expectNoNotice();
    await back(() => f.app.phase('active'));
    expect(screen.getByRole('alert')).toHaveTextContent(lostFile);
    expect(f.send).not.toHaveBeenCalled();
  });

  test('is named only after the unlock', async () => {
    await sendFile();
    await leave(() => {
      f.app.phase('background');
      f.app.loseProtection();
      ended();
    });
    await act(async () => f.app.phase('active'));
    expectNoNotice();
    await back(() => f.app.regainProtection());
    expect(input().props.value).toBe(typed);
    expect(screen.getByRole('alert')).toHaveTextContent(lostFile);
  });

  test('is not named after the return when its conversation was deleted', async () => {
    await sendFile();
    await leave(() => {
      f.app.phase('inactive');
      ended();
    });
    await act(async () => {
      await f.store.remove(f.current);
    });
    await back(() => f.app.phase('active'));
    expectNoNotice();
  });
});

const ids = new Set(['synthetic-recording', 'synthetic-mass']);
describe.each(documentKinds)('a chosen %s', kind => {
  test.each(['open', 'closed'])(
    'follows its deleted source once with the screen %s',
    async how => {
      await attachDocument(kind);
      await type();
      if (how === 'closed') await cleanup();
      const changed = jest.fn();
      drafts().documents.subscribe(changed);
      await act(async () =>
        notifyLocalSourceDeleted('local', new Set(['another-source'])),
      );
      // A saved result may cite any record, so every deletion ends it.
      expect(changed).toHaveBeenCalledTimes(kind === 'material' ? 1 : 0);
      await act(async () => notifyLocalSourceDeleted('local', ids));
      expect(changed).toHaveBeenCalledTimes(kind === 'file' ? 0 : 1);
      const document = drafts().documents.find(kind);
      if (kind === 'recording') expect(document).toBeUndefined();
      else expect(document?.retired).toBe(kind === 'file' ? undefined : true);
      if (how === 'closed') await render(f.renderScreen());
      expect(Boolean(chip(kind))).toBe(kind !== 'recording');
      expect(input().props.value).toBe(typed);
    },
  );

  test('goes with all data while the screen is closed', async () => {
    await attachDocument(kind);
    await cleanup();
    notifyLocalDataCleared();
    expect(drafts().documents.all()).toEqual([]);
  });
});

test.each(['material', 'health'] as const)(
  'a %s whose source is gone says so only in the active app',
  async kind => {
    await attachDocument(kind);
    await type();
    await act(async () => notifyLocalSourceDeleted('local', ids));
    await leave(() => f.app.phase('inactive'));
    await pressSend();
    expect(Alert.alert).not.toHaveBeenCalled();
    await back(() => f.app.phase('active'));
    await pressSend();
    expect(Alert.alert).toHaveBeenCalledWith(
      t(`ragConversation.${kind}.blocked`),
    );
    expect(f.send).not.toHaveBeenCalled();
  },
);

test('leaving the app ends the Send of health records and keeps them', async () => {
  let signal: AbortSignal | undefined;
  f.send.mockImplementationOnce(
    (_question, _history, _signal, observer) =>
      new Promise(resolve => {
        signal = observer?.selectedHealthRecords?.signal;
        signal!.addEventListener('abort', () =>
          resolve({ status: 'failure', kind: 'cancelled' }),
        );
      }),
  );
  await attachDocument('health');
  await type();
  await pressSend();
  await waitFor(() => expect(signal?.aborted).toBe(false));
  await leave(() => f.app.phase('inactive'));
  expect(signal?.aborted).toBe(true);
  expect(chip('health')).toBeTruthy();
});

test('an open health list closes when the model changes', async () => {
  await openSource('건강 기록');
  expect(screen.getByTestId('conversation-health-window')).toBeTruthy();
  await f.changeRevision();
  expect(screen.queryByTestId('conversation-health-window')).toBeNull();
});
