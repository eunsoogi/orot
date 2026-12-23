import './remoteConversationKeychain';
import { useMemo } from 'react';
import { act, render } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { ConversationScreen } from '../../../ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../../ragConversation/ConversationSessionsContext';
import {
  activeSessionExecution,
  setup,
} from '../../../ragConversation/testSupport/continuousSessionFixture';
import { useAppAiServices } from '../../../routes/AppConversationScene';
import type { AiFeatureServiceDependencies } from '../featureServiceDependencies';
import { composerOpeningConsent } from './composerOpeningConsent';
import {
  composerOpeningRoute,
  type ComposerOpeningReply as Reply,
  type ComposerOpeningRoute,
} from './composerOpeningRoute';
import { installComposerOpeningSelection } from './composerOpeningSelection';
import { installReceiptFixturePlatform } from './conversationReceiptFixturePlatform';
import { localData } from './featureServiceFixtures';

export const composerOpeningId = 'conversation-assistant-opening-message';

/** Mounts the composer on the services the app builds: the saved choice, its
 * selection witness, the session options and the consent check are the shipping
 * ones. Only the transports and the final answer step are synthetic. */
export async function mountComposerOpening(
  route: ComposerOpeningRoute,
  reply: Reply,
  hooks: Readonly<{
    beforeReview?: () => Promise<void>;
    beforeAnswer?: () => Promise<void>;
    /** Leaves the model chosen, but without a confirmed permission. */
    unapproved?: true;
  }> = {},
) {
  const f = await setup();
  const events: string[] = [];
  const restore = installReceiptFixturePlatform(event => events.push(event));
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  let turn = composerOpeningRoute(route, reply);
  const chosen = await installComposerOpeningSelection(() => turn);
  const { providerId, modelId } = chosen.selection;
  const answerStarted = jest.fn();
  const answerWritten = jest.fn();
  const permissionChecks = jest.fn();
  const consent = composerOpeningConsent(
    f.database,
    chosen.selection,
    async request => {
      permissionChecks();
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
    },
  );
  // The on-device model sends nothing out, so Settings saves no grant for it.
  const approve = async () => {
    if (route !== 'apple') await consent.approve();
  };
  if (!hooks.unapproved) await approve();
  const dependencies: AiFeatureServiceDependencies = {
    loadLocalData: async () => ({
      ...localData([]).data,
      openConversationArtifactStorage: async () => f.storage,
    }),
    ragRunner: async options => {
      answerStarted();
      await hooks.beforeAnswer?.();
      // Use the same selected adapter and consent check, but keep the final
      // orchestration deterministic.
      const { provider, execution, consent: port } = options.workflow;
      const payload: OutboundProcessingRequest['payload'] = {
        messages: [{ role: 'user', content: '합성 본문 요청' }],
      };
      const { signal } = new AbortController();
      if (
        execution.remoteProcessing &&
        (await port.authorize({ ...execution, payload, signal })) !==
          'authorized'
      )
        throw new Error('The answer has no permission.');
      const response = await provider.generate(payload);
      if (!response.ok) throw new Error('Missing synthetic final answer.');
      answerWritten();
      options.onValidatedEvidence?.([]);
      return { status: 'answer', answer: response.value.text, citations: [] };
    },
  };
  let store: ReturnType<typeof useConversationSessions> | undefined;
  type Services = ReturnType<typeof useAppAiServices>['services'];
  function Composer({ services }: { services: Services }) {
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
  function App() {
    const { services, disclosureSheet } = useAppAiServices(dependencies);
    const settings = useMemo(
      () => ({
        ...f.options,
        ...services.conversationSessionOptions(),
        execution: activeSessionExecution(),
      }),
      [services],
    );
    return (
      <ConversationSessionsProvider options={settings}>
        <Composer services={services} />
        {disclosureSheet}
      </ConversationSessionsProvider>
    );
  }
  const view = await render(
    <consent.Boundary>
      <App />
    </consent.Boundary>,
  );
  await act(async () => {
    await store?.synchronizeModel();
  });
  return {
    ...chosen,
    /** A new key ends the old permission, so Settings asks for it again. */
    reconnect: async () => {
      await chosen.reconnect();
      await approve();
    },
    events,
    storage: f.storage,
    answerStarted,
    answerWritten,
    permissionChecks,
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
      chosen.restore();
      f.close();
      jest.restoreAllMocks();
    },
  };
}
