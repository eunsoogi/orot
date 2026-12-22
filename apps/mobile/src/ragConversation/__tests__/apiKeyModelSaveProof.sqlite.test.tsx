import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../testSupport/hideConversationSavedRecaps';
import { render, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { captureNativeConversationSelectionWitness } from '../../aiFeatures/integration/conversationNativeSelectionWitness';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { typedRemember } from '../../aiFeatures/integration/testSupport/typedRememberFixture';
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
import {
  activeSessionExecution,
  setup,
} from '../testSupport/continuousSessionFixture';
import { submitPossibilityFixture as submit } from '../testSupport/semanticPossibilityBookmarkFixture';

const statement = '저는 라일락 프로젝트의 표지를 수채화로 만들어요.';
const question = `${statement} 이 내용을 기억해 줘.`;
const providers = [
  ...apiKeyProviders.map(provider => provider.id),
  OPENAI_RESPONSES_PROVIDER_ID,
];

/** Only the key and the model reply are synthetic; the selection, session and
 * mounted send are the app's own. */
function optionFor(providerId: string, isCurrent: () => boolean) {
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
async function send(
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
  const option = optionFor(providerId, () => keyCurrent);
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
    await submit(question);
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

test.each(providers)(
  'a typed remember request is saved with the proof the app gives %s',
  async providerId => {
    await send(providerId, async owner => {
      const result = await typedRemember(providerId, {
        question,
        statement,
        owner,
      });
      expect(result.offered[0]).toContain(ids.currentStatement);
      expect(result.steps).toEqual(['model', `confirm: ${statement}`, 'save']);
      expect(result.saved).toEqual([statement]);
    });
  },
);

test.each(providers)(
  'a replaced key ends the proof of %s, which admits no routing call',
  async providerId => {
    await send(providerId, async (owner, replaceKey) => {
      expect(owner).toMatchObject({ providerId, savesOnly: true });
      expect(await owner!.recheck(new AbortController().signal)).toBe(true);
      replaceKey();
      expect(owner!.current()).toBe(false);
      expect(await owner!.recheck(new AbortController().signal)).toBe(false);
    });
  },
);

test.each(providers)(
  'a changed model choice ends the proof of %s',
  async providerId => {
    await send(providerId, async owner => {
      expect(owner!.current()).toBe(true);
      await providerSelectionStore.save({ providerId, modelId: 'other' });
      expect(owner!.current()).toBe(false);
    });
  },
);
