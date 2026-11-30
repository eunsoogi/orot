import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ConversationScreen } from '../ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import type { ConversationExecutionAdapter } from '../conversationExecutionLease';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { conversationChoiceActions } from '../selectConversationChoice';
import { setup } from '../testSupport/continuousSessionFixture';
import {
  countVisitFixtureCompletions,
  renderMountedVisitTemplate,
  submitVisitFixturePrompt,
} from '../testSupport/mountedVisitTemplateFixture';
import { appointment } from '../../agent/visitQuestions/testing/persistenceFixtures';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { createConversationSummaryIntegration } from '../../aiFeatures/integration/conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { syntheticTemplateTransport } from '../../aiFeatures/integration/testSupport/conversationTemplateTransportFixture';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { nativeChatGPTSelectionServices } from '../../providers/selection/chatGPTServices';

jest.mock('../ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));

const followup = '이 검사는 어떻게 진행하는지 궁금해. 질문으로 만들어줘.';
test.each(
  (['apple', 'pcc', 'chatgpt'] as const).flatMap(route =>
    [true, false].map(prior => [route, prior] as const),
  ),
)(
  '%s adapter keeps visit follow-up bound to the active card: prior=%s',
  async (route, prior) => {
    const f = await setup();
    const native = syntheticTemplateTransport(
      route,
      'visit-questions-followup',
      () => {},
    );
    const { provider } = native;
    const modelId = 'selected-model';
    const selection = { providerId: provider.id, modelId };
    const remote = route !== 'apple';
    const selected = {
      status: 'ready' as const,
      selection,
      provider,
      modelId,
      option: {
        provider,
        modelId,
        displayName: 'Synthetic selected model',
        privacyBoundary: remote
          ? ('selected-context-remote' as const)
          : ('on-device' as const),
        availability: { status: 'available' as const },
      },
      remoteProcessing: remote,
      recipient: 'synthetic-selected-recipient',
    };
    const execution: ConversationExecutionAdapter = {
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => true,
      begin: async () => true,
      isActive: async () => true,
      end: jest.fn(),
      subscribe: () => () => {},
    };
    const options = {
      ...f.options,
      ...continuousSessionOption(
        async () => selected,
        async () => f.storage,
        () => id => (id === provider.id ? () => true : null),
      ),
      execution,
    };
    const finish: ConversationScreenProps['onSend'] = async (
      question,
      _history,
      signal,
      observer,
    ) => {
      await observer?.onRetentionCandidate?.(
        {
          question,
          answer: '합성 응답',
          ...selection,
          sources: [],
          citations: [],
        },
        signal!,
      );
      return { status: 'answer', answer: '합성 응답', citations: [] };
    };
    const ordinary = jest.fn(finish);
    const visit = jest.fn<
      ReturnType<NonNullable<ConversationScreenProps['prepareVisitQuestions']>>,
      Parameters<NonNullable<ConversationScreenProps['prepareVisitQuestions']>>
    >(async (...args) => ({
      ...(await finish(...args)),
      status: 'answer',
      answer: '합성 응답',
      citations: [],
      visitQuestions: {
        appointment,
        review: {
          ownerKey: 'synthetic',
          items: [],
          caveats: [],
          expectedSavedQuestions: [],
        },
        validateSource: async () => true,
      },
    }));
    const authorize = jest.fn(async () => 'authorized' as const);
    const integration = createConversationSummaryIntegration({
      consent: { authorize },
      dependencies: {},
      loadData: async () => {
        throw new Error('Proposal must not read records');
      },
      selectedAi: async () => selected,
      registry: new LocalEvidenceReferenceRegistry(),
      diseaseRunner: jest.fn(),
      sendRagMessage: ordinary,
      loadSavedVisitQuestions: jest.fn(),
    });
    jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(selection);
    jest
      .spyOn(nativeChatGPTSelectionServices, 'loadAccountSummary')
      .mockResolvedValue({
        issuedClientID: 'synthetic',
        requiresSignIn: false,
        hasDirectPlanAccess: true,
      });
    let sessions: ReturnType<typeof useConversationSessions> | undefined;
    function Composer() {
      const store = useConversationSessions();
      sessions = store;
      const choices = conversationChoiceActions(store, () => true);
      return (
        <ConversationScreen
          onSend={integration.sendRagMessage}
          prepareVisitQuestions={visit}
          retainedActions={{ visitQuestions: choices.onOpenVisitQuestions }}
          renderVisitQuestions={renderMountedVisitTemplate}
          onBack={jest.fn()}
          onOpenSource={jest.fn()}
        />
      );
    }
    const view = await render(
      <ConversationSessionsProvider options={options}>
        <Composer />
      </ConversationSessionsProvider>,
    );
    try {
      await act(async () => {
        await sessions?.synchronizeModel();
      });
      if (prior) {
        await fireEvent.press(
          screen.getByTestId('conversation-open-visit-questions'),
        );
        await screen.findByTestId('inline-visit-regenerate');
        expect(native.calls()).toBe(0);
      }
      await submitVisitFixturePrompt(followup);
      if (prior) {
        await waitFor(() =>
          expect(screen.getAllByTestId('inline-visit-regenerate')).toHaveLength(
            2,
          ),
        );
        expect(visit).toHaveBeenCalledTimes(2);
        expect(visit.mock.calls[1]?.[4]).toMatchObject({
          intent: 'visit-questions',
          appointmentId: appointment.id,
        });
        expect(ordinary).not.toHaveBeenCalled();
      } else {
        await screen.findByText('합성 응답');
        expect(visit).not.toHaveBeenCalled();
        expect(ordinary).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('inline-visit-regenerate')).toBeNull();
      }
      expect(native.calls()).toBe(1);
      native.assertRequest(
        followup,
        prior
          ? 'active conversation just completed a Visit Questions template'
          : undefined,
      );
      expect(authorize).toHaveBeenCalledTimes(Number(remote));
      expect(await countVisitFixtureCompletions(f.database)).toBe(
        prior ? 2 : 1,
      );
    } finally {
      await view.unmount();
      jest.restoreAllMocks();
      f.store.dispose();
      f.close();
    }
  },
);
