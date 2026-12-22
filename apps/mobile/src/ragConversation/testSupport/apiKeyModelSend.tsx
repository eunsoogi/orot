import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import './hideConversationSavedRecaps';
import { render, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { captureNativeConversationSelectionWitness } from '../../aiFeatures/integration/conversationNativeSelectionWitness';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { apiKeyCredentialStore } from '../../providers/apiKey/apiKeyCredentialStore';
import {
  apiKeyProviderDescriptor,
  apiKeyProviders,
} from '../../providers/apiKey/apiKeyProviderRegistry';
import { apiKeyOption } from '../../providers/apiKey/apiKeySelectionOptions';
import { attestConversationResponsesOption } from '../../providers/openAiResponses/openAiResponsesCatalogPolicy';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../../providers/openAiResponses/openAiResponsesIdentity';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { ConversationScreen } from '../ConversationScreen';
import { ConversationSessionsProvider } from '../ConversationSessionsContext';
import type { ConversationTemplateOwner } from '../conversationTemplateOwner';
import { activeSessionExecution, setup } from './continuousSessionFixture';
import { submitPossibilityFixture as submit } from './semanticPossibilityBookmarkFixture';

export const apiKeyModels = [
  ...apiKeyProviders.map(provider => provider.id),
  OPENAI_RESPONSES_PROVIDER_ID,
];

/** Only the key and the model reply are synthetic; the selection, session and
 * mounted send are the app's own. */
export function selectedModelOption(
  providerId: string,
  isCurrent: () => boolean,
) {
  const descriptor = apiKeyProviderDescriptor(providerId);
  return descriptor
    ? apiKeyOption(
        descriptor,
        { id: apple.modelId, displayName: 'Synthetic' },
        apiKeyCredentialStore(descriptor),
        { epoch: 'a'.repeat(64), isCurrent, subscribe: () => () => {} },
      )
    : attestConversationResponsesOption(
        { ...apple, provider: { ...apple.provider, id: providerId } },
        isCurrent,
      );
}

/** Sends one typed request and runs `check` while that send is still active. */
export async function sendWithApiKeyModel(
  providerId: string,
  check: (
    owner: ConversationTemplateOwner | undefined,
    replaceKey: () => void,
  ) => Promise<void>,
) {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const selection = { providerId, modelId: apple.modelId };
  jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(selection);
  let keyCurrent = true;
  const option = selectedModelOption(providerId, () => keyCurrent);
  const f = await setup(selection);
  const onSend = jest.fn(async (...sent: readonly unknown[]) => {
    const observer = sent[3] as {
      templateProposalOwner?: ConversationTemplateOwner;
    };
    await check(observer.templateProposalOwner, () => {
      keyCurrent = false;
    });
    return { status: 'answer' as const, answer: '합성 응답', citations: [] };
  });
  const view = await render(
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
            remoteProcessing: true,
          }),
          async () => f.storage,
          captureNativeConversationSelectionWitness,
        ),
        execution: activeSessionExecution(),
      }}
    >
      <ConversationScreen
        onSend={onSend}
        onBack={() => {}}
        onOpenSource={() => {}}
      />
    </ConversationSessionsProvider>,
  );
  try {
    await submit('이전 내용을 다음에도 볼 수 있을까요?');
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    await onSend.mock.results[0]!.value;
  } finally {
    await view.unmount();
    AppState.currentState = phase;
    jest.restoreAllMocks();
    f.store.dispose();
    f.close();
  }
}
