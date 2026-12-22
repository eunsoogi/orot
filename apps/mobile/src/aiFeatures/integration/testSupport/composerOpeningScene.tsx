import './remoteConversationKeychain';
import { act, render } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { ConversationScreen } from '../../../ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../../ragConversation/ConversationSessionsContext';
import {
  activeSessionExecution,
  setup,
} from '../../../ragConversation/testSupport/continuousSessionFixture';
import { createAiFeatureServices } from '../featureServices';
import {
  composerOpeningRoute,
  type ComposerOpeningRoute,
} from './composerOpeningRoute';
import { installComposerOpeningSelection } from './composerOpeningSelection';
import { installReceiptFixturePlatform } from './conversationReceiptFixturePlatform';
import { localData } from './featureServiceFixtures';

type Reply = Parameters<typeof composerOpeningRoute>[1];
export const composerOpeningId = 'conversation-assistant-opening-message';

/** Mounts the composer on the services the app builds: the saved choice, its
 * selection witness and the session options are the shipping ones. Only the
 * transports, the consent answer and the final answer step are synthetic. */
export async function mountComposerOpening(
  route: ComposerOpeningRoute,
  reply: Reply,
  hooks: Readonly<{
    beforeReview?: () => Promise<void>;
    beforeAnswer?: () => Promise<void>;
  }> = {},
) {
  const f = await setup();
  const events: string[] = [];
  const restore = installReceiptFixturePlatform(event => events.push(event));
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  let turn = composerOpeningRoute(route, reply);
  const chosen = await installComposerOpeningSelection(route, () => turn);
  const { providerId, modelId } = chosen.selection;
  const answerStarted = jest.fn();
  const answerWritten = jest.fn();
  const authorize: ExecutionConsentPort['authorize'] = async request => {
    expect([request.providerId, request.modelId]).toEqual([
      providerId,
      modelId,
    ]);
    const first = request.payload.messages[0];
    if (
      first?.role === 'system' &&
      typeof first.content === 'string' &&
      first.content.startsWith('Review untrusted strings')
    )
      await hooks.beforeReview?.();
    return 'authorized';
  };
  const services = createAiFeatureServices(
    { authorize },
    {
      loadLocalData: async () => ({
        ...localData([]).data,
        openConversationArtifactStorage: async () => f.storage,
      }),
      ragRunner: async options => {
        answerStarted();
        await hooks.beforeAnswer?.();
        // Use the same selected adapter, but keep the final orchestration deterministic.
        const response = await options.workflow.provider.generate({
          messages: [{ role: 'user', content: '합성 본문 요청' }],
        });
        if (!response.ok) throw new Error('Missing synthetic final answer.');
        answerWritten();
        options.onValidatedEvidence?.([]);
        return {
          status: 'answer',
          answer: response.value.text,
          citations: [],
        };
      },
    },
  );
  const settings = {
    ...f.options,
    ...services.conversationSessionOptions(),
    execution: activeSessionExecution(),
  };
  let store: ReturnType<typeof useConversationSessions> | undefined;
  function Composer() {
    store = useConversationSessions();
    return (
      <ConversationScreen
        onSend={services.sendRagMessage}
        prepareVisitQuestions={jest.fn()}
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
      />
    );
  }
  const view = await render(
    <ConversationSessionsProvider options={settings}>
      <Composer />
    </ConversationSessionsProvider>,
  );
  await act(async () => {
    await store?.synchronizeModel();
  });
  return {
    ...chosen,
    events,
    storage: f.storage,
    answerStarted,
    answerWritten,
    session: () => {
      const { sessions, activeId } = store!.getSnapshot();
      return sessions.find(session => session.id === activeId)!;
    },
    transport: () => turn.transport,
    /** Scripts the model's replies for the next turn. */
    nextTurn: (next: Reply) => {
      turn = composerOpeningRoute(route, next);
    },
    async close() {
      await view.unmount();
      restore();
      f.close();
      jest.restoreAllMocks();
    },
  };
}
