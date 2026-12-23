import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../ragConversation/testSupport/hideConversationSavedRecaps';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { rememberingModel } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { ConversationScreen } from '../../ragConversation/ConversationScreen';
import { ConversationSessionsProvider } from '../../ragConversation/ConversationSessionsContext';
import {
  activeSessionExecution,
  setup,
} from '../../ragConversation/testSupport/continuousSessionFixture';
import { submitPossibilityFixture as submit } from '../../ragConversation/testSupport/semanticPossibilityBookmarkFixture';
import { serializeTransactions } from '../../storage/testSupport/serializeTransactions';
import { startLocalDataClear } from '../localDataClearSession';
import { serveLocalDatabase } from '../testSupport/localDataClearFixture';
import { withLocalDataClearRemount } from '../withLocalDataClearRemount';

const installRecorder = mockNativeModulePerTest('RecordingModule');
const deleted = '라일락 프로젝트 표지는 수채화예요.';

test.each([APPLE_PROVIDER_ID, 'chatgpt-plan:owner:synthetic'])(
  'nothing said before a clear reaches %s afterwards',
  async providerId => {
    const app = captureDisplayTransitions();
    const f = await setup({ providerId, modelId: 'a' });
    serializeTransactions(f.database);
    serveLocalDatabase(f.database);
    installRecorder({
      getState: async () => ({ id: null, status: 'idle' }),
      removeLocalDataFiles: async () => [],
    });
    const { sendRagMessage, generate } = rememberingModel({
      providerId,
      database: f.database,
      storage: f.storage,
    });
    const Conversation = withLocalDataClearRemount(() => (
      <ConversationSessionsProvider
        options={{ ...f.options, execution: activeSessionExecution() }}
      >
        <ConversationScreen
          onSend={sendRagMessage}
          onBack={() => {}}
          onOpenSource={() => {}}
        />
      </ConversationSessionsProvider>
    ));
    const view = await render(<Conversation />);
    /** Sends one message and returns all that the model was given for it. */
    const send = async (words: string) => {
      const asked = generate.mock.calls.length;
      const input = await screen.findByTestId('rag-conversation-input');
      await waitFor(() => expect(input).toBeEnabled());
      await submit(words);
      await waitFor(() =>
        expect(generate.mock.calls.length).toBeGreaterThan(asked),
      );
      await screen.findByText(words);
      return JSON.stringify(generate.mock.calls.slice(asked));
    };
    try {
      expect(await send(deleted)).toContain(deleted);
      // The conversation is part of every later question until it is deleted.
      expect(await send('두 번째 질문이에요.')).toContain(deleted);

      await act(() => startLocalDataClear());
      expect(screen.queryByText(deleted)).toBeNull();
      expect(await send('세 번째 질문이에요.')).not.toContain('라일락');
      expect(screen.queryByText(deleted)).toBeNull();
    } finally {
      await view.unmount();
      app.restore();
      f.store.dispose();
      f.close();
    }
  },
);
