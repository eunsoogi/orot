import '../../../test-support/mocks/conversationExecution';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { captureNativeConversationSelectionWitness } from '../../aiFeatures/integration/conversationNativeSelectionWitness';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { rememberingModel } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { ConversationScreen } from '../../ragConversation/ConversationScreen';
import { ConversationSessionsProvider } from '../../ragConversation/ConversationSessionsContext';
import { selectedModelOption } from '../../ragConversation/testSupport/apiKeyModelSend';
import {
  activeSessionExecution,
  setup,
} from '../../ragConversation/testSupport/continuousSessionFixture';
import { submitPossibilityFixture as submit } from '../../ragConversation/testSupport/semanticPossibilityBookmarkFixture';
import * as secureDatabase from '../../storage/secureDatabase';
import { serializeTransactions } from '../../storage/testSupport/serializeTransactions';
import { startLocalDataClear } from '../localDataClearSession';
import { serveLocalDatabase } from '../testSupport/localDataClearFixture';
import { withLocalDataClearRemount } from '../withLocalDataClearRemount';

jest.mock('../../storage/officialDatabaseClient', () =>
  require('../../../test-support/opSqliteMock').opSqliteMock(
    'synthetic-library',
  ),
);
const installRecorder = mockNativeModulePerTest('RecordingModule');
const deleted = '라일락 프로젝트 표지는 수채화예요.';

test.each([APPLE_PROVIDER_ID, 'chatgpt-plan:owner:synthetic'])(
  'nothing said before a clear reaches %s afterwards',
  async providerId => {
    const app = captureDisplayTransitions();
    jest
      .mocked(conversationExecutionNative)
      .mockReturnValue(activeSessionExecution());
    const selection = { providerId, modelId: apple.modelId };
    const load = jest
      .spyOn(providerSelectionStore, 'load')
      .mockResolvedValue(selection);
    const option = selectedModelOption(providerId, () => true);
    const f = await setup(selection);
    serializeTransactions(f.database);
    const openers = [
      jest.spyOn(secureDatabase, 'openLocalAgentMemoryDatabase'),
      jest.spyOn(secureDatabase, 'openLocalStorage'),
    ];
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
        options={{
          ...f.options,
          ...continuousSessionOption(
            async () => ({
              status: 'ready' as const,
              selection,
              option,
              provider: option.provider,
              modelId: option.modelId,
              recipient: 'Synthetic model',
              remoteProcessing: providerId !== apple.provider.id,
            }),
            async () => f.storage,
            captureNativeConversationSelectionWitness,
          ),
          execution: activeSessionExecution(),
        }}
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
      for (const spy of [load, ...openers]) spy.mockRestore();
      f.store.dispose();
      f.close();
    }
  },
);
