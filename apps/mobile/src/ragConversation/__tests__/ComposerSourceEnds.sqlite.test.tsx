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
} from '../testSupport/composerDocumentChoices';
import { t } from '../../i18n';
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

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);
let f: Awaited<ReturnType<typeof composerDocumentScreen>>;
beforeEach(async () => {
  f = await composerDocumentScreen(['on-device', 'external']);
});
afterEach(() => f.dispose());
const drafts = () => f.store.directPhotoDrafts;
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
    await f.leave(() => f.app.phase('inactive'));
    await pressSend();
    expect(Alert.alert).not.toHaveBeenCalled();
    await f.back(() => f.app.phase('active'));
    await pressSend();
    expect(Alert.alert).toHaveBeenCalledWith(
      t(`ragConversation.${kind}.blocked`),
    );
    expect(f.send).not.toHaveBeenCalled();
  },
);

test('leaving the app does not end the Send of health records', async () => {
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
  await f.leave(() => f.app.phase('inactive'));
  expect(signal?.aborted).toBe(false);
  expect(chip('health')).toBeTruthy();
});

test('an open health list closes when the model changes', async () => {
  await openSource('건강 기록');
  expect(screen.getByTestId('conversation-health-window')).toBeTruthy();
  await f.changeRevision();
  expect(screen.queryByTestId('conversation-health-window')).toBeNull();
});
