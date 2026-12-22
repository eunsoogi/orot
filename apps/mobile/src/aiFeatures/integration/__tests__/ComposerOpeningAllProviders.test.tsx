import '../testSupport/remoteConversationKeychain';
import { deferred } from '../../../../test-support/deferred';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import * as openAI from '../../../providers/openai';
import { nativeChatGPTSelectionServices } from '../../../providers/selection/chatGPTServices';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { ConversationScreen } from '../../../ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../../ragConversation/ConversationSessionsContext';
import {
  activeSessionExecution,
  setup,
} from '../../../ragConversation/testSupport/continuousSessionFixture';
import { submitVisitFixturePrompt } from '../../../ragConversation/testSupport/mountedVisitTemplateFixture';
import { continuousSessionOption } from '../continuousSessionOption';
import { createAiFeatureServices } from '../featureServices';
import {
  composerOpeningRoute,
  composerOpeningCases,
  holdReviewLimit,
} from '../testSupport/composerOpeningRoute';
import {
  localData,
  selectionStore,
} from '../testSupport/featureServiceFixtures';
import { installReceiptFixturePlatform } from '../testSupport/conversationReceiptFixturePlatform';
import {
  syntheticPlanCatalog,
  syntheticPlanCredential,
} from '../testSupport/syntheticPlanCatalog';

const question = '최근 합성 측정 기록을 알려줘.';
const opening = '함께 살펴볼게요.';
const copy = '합성 최종 답변이에요.';
const openingId = 'conversation-assistant-opening-message';
const account = {
  issuedClientID: 'synthetic',
  hasDirectPlanAccess: true,
  requiresSignIn: false,
};

test.each(composerOpeningCases)(
  'shows only an opening reviewed in time, and none for an urgent turn: %s %s',
  async (route, outcome) => {
    const urgent = outcome === 'urgent';
    const late = outcome === 'late';
    // An urgent turn would show its opening if anything still asked for a review.
    const verdict = outcome === 'DENY' ? 'DENY' : 'ALLOW';
    const reviews = urgent ? 0 : 1;
    const shown = outcome === 'ALLOW' ? 1 : 0;
    const f = await setup();
    const events: string[] = [];
    const restore = installReceiptFixturePlatform(event => events.push(event));
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);
    const reviewAuthorization = deferred();
    const permitFinal = deferred();
    const lateVerdict = deferred();
    const limit = late ? holdReviewLimit() : undefined;
    const reviewGateSeen = jest.fn();
    const finalSeen = jest.fn();
    const answerStarted = jest.fn();
    const { transport, option, modelId } = composerOpeningRoute(route, {
      opening,
      review: verdict,
      finalText: copy,
      urgency: urgent ? 'urgent' : 'not-urgent',
      ...(late && { beforeVerdict: () => lateVerdict.promise }),
    });
    const listModels = jest.fn(async () => ({ ok: true as const, value: [] }));
    const provider = transport.provider;
    const selection = { providerId: provider.id, modelId };
    const selected = {
      status: 'ready' as const,
      selection,
      provider,
      modelId,
      option,
      remoteProcessing: route !== 'apple',
      recipient: 'Synthetic selected recipient',
    };
    jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(selection);
    if (route === 'chatgpt') {
      // Ordinary conversations use a saved catalog receipt, not a live refresh.
      syntheticPlanCredential();
      syntheticPlanCatalog(account.issuedClientID, () => [
        { slug: modelId, displayName: 'Synthetic' },
      ]);
      jest.spyOn(openAI, 'createOpenAIPlanProvider').mockReturnValue(provider);
      jest
        .spyOn(nativeChatGPTSelectionServices, 'loadAccountSummary')
        .mockResolvedValue(account);
    }
    const authorize: ExecutionConsentPort['authorize'] = async request => {
      expect([request.providerId, request.modelId]).toEqual([
        selection.providerId,
        modelId,
      ]);
      const first = request.payload.messages[0];
      if (
        first?.role === 'system' &&
        typeof first.content === 'string' &&
        first.content.startsWith('Review untrusted strings')
      ) {
        reviewGateSeen();
        await reviewAuthorization.promise;
      }
      return 'authorized';
    };
    const services = createAiFeatureServices(
      { authorize },
      {
        selectedAi: {
          selectionStore: selectionStore(selection),
          loadSavedApiKeyOption: async () => option,
          loadAppleOption: async () => option,
          loadPccOption: async () => option,
          chatGPTServices: {
            listAccounts: async () => [account],
            listModels,
            signIn: jest.fn(),
            signOut: jest.fn(),
            cancelSignIn: jest.fn(),
          },
        },
        loadLocalData: async () => ({
          ...localData([]).data,
          openConversationArtifactStorage: async () => f.storage,
        }),
        ragRunner: async options => {
          answerStarted();
          await permitFinal.promise;
          // Use the same selected adapter, but keep the final orchestration deterministic.
          const response = await options.workflow.provider.generate({
            messages: [{ role: 'user', content: '합성 본문 요청' }],
          });
          if (!response.ok) throw new Error('Missing synthetic final answer.');
          expect(response.value.text).toBe(copy);
          finalSeen();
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
      ...continuousSessionOption(
        async () => selected,
        async () => f.storage,
        () => id => (id === provider.id ? () => true : null),
      ),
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
    try {
      await act(async () => {
        await store?.synchronizeModel();
      });
      await submitVisitFixturePrompt(question);
      if (urgent) {
        await waitFor(() => expect(answerStarted).toHaveBeenCalledTimes(1));
        expect(reviewGateSeen).not.toHaveBeenCalled();
      } else {
        // The on-device model needs no transfer consent, so nothing holds its review.
        if (route !== 'apple') {
          await waitFor(() => expect(reviewGateSeen).toHaveBeenCalledTimes(1));
          expect(transport.reviews()).toBe(0);
          expect(answerStarted).not.toHaveBeenCalled();
          expect(screen.queryByTestId(openingId)).toBeNull();
          await act(async () => reviewAuthorization.resolve());
        }
        if (late) {
          await waitFor(() => expect(transport.reviews()).toBe(1));
          expect(answerStarted).not.toHaveBeenCalled();
          await act(async () => limit?.reach());
          await waitFor(() => expect(answerStarted).toHaveBeenCalledTimes(1));
          // The answer is still unwritten when the late ALLOW arrives.
          await act(async () => lateVerdict.resolve());
        } else
          await waitFor(() =>
            expect(events).toContain(
              verdict === 'ALLOW'
                ? 'opening_display:completed'
                : 'opening_review:invalid_output',
            ),
          );
      }
      expect(transport.calls()).toBe(1);
      expect(transport.reviews()).toBe(reviews);
      expect(finalSeen).not.toHaveBeenCalled();
      expect(screen.queryByText(copy)).toBeNull();
      if (shown) {
        expect(await screen.findByTestId(openingId)).toHaveTextContent(opening);
      } else {
        expect(screen.queryByTestId(openingId)).toBeNull();
      }
      await act(async () => permitFinal.resolve());
      await waitFor(() =>
        expect(screen.getByText(new RegExp(copy))).toBeVisible(),
      );
      expect(finalSeen).toHaveBeenCalledTimes(1);
      // The API fixtures count the answer request as well.
      expect(transport.calls()).toBe(
        route === 'claude' || route === 'gemini' ? 2 : 1,
      );
      expect(transport.reviews()).toBe(reviews);
      if (route === 'chatgpt') expect(listModels).not.toHaveBeenCalled();
      expect(
        events.filter(event => event === 'opening_delivery:completed'),
      ).toHaveLength(shown);
      expect(screen.queryAllByTestId(openingId)).toHaveLength(shown);
      expect(await f.storage.listCompletionIdentities()).toHaveLength(1);
    } finally {
      reviewAuthorization.resolve();
      lateVerdict.resolve();
      permitFinal.resolve();
      limit?.restore();
      await view.unmount();
      restore();
      f.close();
    }
  },
);
