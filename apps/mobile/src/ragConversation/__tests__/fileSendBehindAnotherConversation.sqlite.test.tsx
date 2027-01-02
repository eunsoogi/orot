import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import { act, screen, waitFor } from '@testing-library/react-native';
import {
  attachDocument,
  fileModel,
} from '../testSupport/composerDocumentChoices';
import { consumeVerifiedConversationFile } from '../conversationFileNativeModule';
import { syntheticFileRead } from '../testSupport/approveSyntheticFile';
import { composerDocumentScreen } from '../testSupport/composerDocumentScreen';
import { input, pressSend, type } from '../testSupport/unsentMessageScreen';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

test('a file is sent and answered once when another conversation is opened during its read', async () => {
  const f = await composerDocumentScreen(['external', 'other-model']);
  const answer = 'Synthetic answer about the file';
  const read = Promise.withResolvers<typeof syntheticFileRead>();
  try {
    f.chooseModel('external');
    fileModel('external');
    await f.changeRevision();
    await f.synchronize();
    f.send.mockResolvedValueOnce({ status: 'answer', answer, citations: [] });
    jest
      .mocked(consumeVerifiedConversationFile)
      .mockReturnValueOnce(read.promise);
    await attachDocument('file');
    await type();
    await pressSend();
    await waitFor(() =>
      expect(consumeVerifiedConversationFile).toHaveBeenCalledTimes(1),
    );
    const asked = f.activeId();
    await act(async () => f.store.select(f.earlier));
    expect(f.activeId()).not.toBe(asked);
    await act(async () => read.resolve(syntheticFileRead));
    await waitFor(() => expect(f.session(asked).busy).toBe(false));
    await act(async () => f.store.select(asked));
    await screen.findByText(answer);
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0]![3]).toHaveProperty('selectedLocalFile');
    expect(input().props.value).toBe('');
    expect(f.session(asked).error).toBe('');
  } finally {
    await f.dispose();
  }
});
