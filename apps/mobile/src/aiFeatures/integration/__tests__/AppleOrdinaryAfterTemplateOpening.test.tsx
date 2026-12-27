import { deferred } from '../../../../test-support/deferred';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { mountableOpeningAppleProvider } from '../testSupport/mountableOpeningAppleProvider';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { APPLE_PCC_MODEL_ID } from '../../../providers/selection/privateCloudCompute';
import type { runRagConversationTurn } from '../../../ragConversation/service';
import { ConversationScreen } from '../../../ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../../ragConversation/ConversationSessionsContext';
import { setup } from '../../../ragConversation/testSupport/continuousSessionFixture';
import { submitVisitFixturePrompt } from '../../../ragConversation/testSupport/mountedVisitTemplateFixture';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { continuousSessionOption } from '../continuousSessionOption';
import { createAiFeatureServices } from '../featureServices';
import { PREPARED_REVIEW_GRACE_MS } from '../preparedOpeningConsent';
import {
  apple,
  localData,
  selectionStore,
} from '../testSupport/featureServiceFixtures';
import { installReceiptFixturePlatform } from '../testSupport/conversationReceiptFixturePlatform';
const opening = '최근 기록의 흐름을 살펴볼게요.';
const copy = '합성 최종 답변이에요.';
const openingID = 'conversation-assistant-opening-message';
test.each([
  'grouped',
  'fragmented',
  'missing-terminal',
  'held-consent',
  'held-review',
  'held-availability',
  'pcc',
] as const)(
  'shows a reviewed opening after Apple classifies an ordinary composer turn: %s',
  async shape => {
    const f = await setup();
    const restore = installReceiptFixturePlatform(() => {});
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);
    const completion = deferred();
    const phase: string[] = [];
    const heldConsent = shape === 'held-consent';
    const heldReview = shape === 'held-review';
    const heldAvailability = shape === 'held-availability';
    const late = heldConsent || heldReview || heldAvailability;
    const cloud = late || shape === 'pcc';
    const preview = deferred();
    // The review is cancelled natively before the answer request starts.
    const cancelled = heldReview ? ['cancelled'] : [];
    const authorize: ExecutionConsentPort['authorize'] = async request => {
      const first = request.payload.messages[0];
      if (
        heldConsent &&
        first?.role === 'system' &&
        typeof first.content === 'string' &&
        first.content.startsWith('Review untrusted strings')
      ) {
        phase.push('consent');
        await preview.promise;
      }
      return 'authorized';
    };
    const provider = mountableOpeningAppleProvider({
      phase,
      opening,
      copy,
      shape,
      cloud,
      heldReview,
      heldAvailability,
      preview: preview.promise,
    });
    const option = {
      ...apple,
      provider,
      modelId: cloud ? APPLE_PCC_MODEL_ID : apple.modelId,
      privacyBoundary: cloud
        ? ('selected-context-remote' as const)
        : ('on-device' as const),
    };
    const selection = { providerId: provider.id, modelId: option.modelId };
    jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(selection);
    let streamFirstText = () => {};
    const finalAdmission = deferred();
    const services = createAiFeatureServices(
      { authorize },
      {
        selectedAi: {
          selectionStore: selectionStore(selection),
          loadAppleOption: async () => option,
          loadPccOption: async () => option,
        },
        loadLocalData: async () => ({
          ...localData([]).data,
          openConversationArtifactStorage: async () => f.storage,
        }),
        ragRunner: jest.fn<
          ReturnType<typeof runRagConversationTurn>,
          Parameters<typeof runRagConversationTurn>
        >(async (options, invocation) => {
          streamFirstText = () =>
            invocation?.onTaskStreamEvent?.({
              type: 'text_delta',
              text: '응답 본문',
            });
          if (cloud) {
            // Model entry follows its independent non-preview preparation.
            await finalAdmission.promise;
            await options.workflow.provider.generate({
              messages: [{ role: 'user', content: '합성 본문 요청' }],
            });
          } else phase.push('final');
          await completion.promise;
          options.onValidatedEvidence?.([]);
          return { status: 'answer', answer: copy, citations: [] };
        }),
      },
    );
    const options = {
      ...f.options,
      ...services.conversationSessionOptions(),
      ...continuousSessionOption(
        async () => ({
          status: 'ready',
          selection,
          provider,
          modelId: selection.modelId,
          option,
          remoteProcessing: cloud,
          recipient: 'Synthetic selected recipient',
        }),
        async () => f.storage,
        () => id => (id === provider.id ? () => true : null),
      ),
      execution: {
        bridgeAvailable: true,
        currentPhase: () => 'active' as const,
        protectedDataAvailable: async () => true,
        begin: async () => true,
        isActive: async () => true,
        end: jest.fn(),
        subscribe: () => () => {},
      },
    };
    let store: ReturnType<typeof useConversationSessions> | undefined;
    function MountedComposer() {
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
      <ConversationSessionsProvider options={options}>
        <MountedComposer />
      </ConversationSessionsProvider>,
    );
    try {
      await act(async () => {
        await store?.synchronizeModel();
      });
      await submitVisitFixturePrompt('최근 합성 측정 기록을 알려줘.');
      const previewStage = heldConsent
        ? 'consent'
        : heldAvailability
          ? 'availability'
          : 'review';
      if (cloud) {
        await waitFor(() => expect(phase).toContain(previewStage));
        // The answer request gives the review a short head start.
        if (late) expect(phase).not.toContain('final');
        finalAdmission.resolve();
      }
      // A held review or consent is late: the answer starts without it.
      await waitFor(() => expect(phase).toContain('final'), {
        timeout: PREPARED_REVIEW_GRACE_MS + 2_000,
      });
      expect(phase).toEqual([
        'classified',
        previewStage,
        ...cancelled,
        'final',
      ]);
      expect(screen.queryByText(copy)).toBeNull();
      if (late || shape === 'missing-terminal')
        expect(screen.queryByTestId(openingID)).toBeNull();
      else {
        expect(await screen.findByTestId(openingID)).toHaveTextContent(opening);
      }
      if (heldAvailability) {
        await act(async () => preview.resolve());
        expect(phase).not.toContain('review');
      }
      if (heldReview) {
        // A late ALLOW shows nothing, before or after the first answer text.
        await act(async () => preview.resolve());
        expect(screen.queryByTestId(openingID)).toBeNull();
        await act(async () => streamFirstText());
        expect(screen.queryByTestId(openingID)).toBeNull();
      }
      await act(async () => completion.resolve());
      await waitFor(() =>
        expect(screen.getByText(new RegExp(copy))).toBeVisible(),
      );
      expect(await f.storage.listCompletionIdentities()).toHaveLength(1);
      if (late) {
        // Even a later ALLOW/authorized completion cannot revive the optional reply.
        await act(async () => preview.resolve());
        expect(screen.queryByTestId(openingID)).toBeNull();
        expect(phase).toEqual([
          'classified',
          previewStage,
          ...cancelled,
          'final',
        ]);
      } else if (shape !== 'missing-terminal') {
        expect(screen.getAllByTestId(openingID)).toHaveLength(1);
      }
    } finally {
      completion.resolve();
      finalAdmission.resolve();
      preview.resolve();
      await view.unmount();
      restore();
      f.close();
    }
  },
  20_000,
);
