import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ConversationScreen } from '../ConversationScreen';
import { ConversationSessionsProvider } from '../ConversationSessionsContext';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import type { ConversationExecutionAdapter } from '../conversationExecutionLease';
import { setup } from '../testSupport/continuousSessionFixture';
import { submitVisitFixturePrompt } from '../testSupport/mountedVisitTemplateFixture';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { captureNativeConversationSelectionWitness } from '../../aiFeatures/integration/conversationNativeSelectionWitness';
import { createConversationSummaryIntegration } from '../../aiFeatures/integration/conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import {
  requireSelectedAi,
  resolveSelectedAiProvider,
} from '../../aiFeatures/integration/provider';
import {
  conversationTemplateAdapters,
  stockConversationTemplateTransport,
} from '../../aiFeatures/integration/testSupport/stockConversationTemplateTransport';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';

jest.mock('../ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));

const firstPrompt = '편집한 합성 보고서를 보내 줘';
const ordinaryPrompt = '그 기능은 뭔가요?';
const ordinaryAnswer = '합성 설명';

test.each(
  conversationTemplateAdapters.flatMap(adapter =>
    (['possibilities', 'health-summary', 'daily-report'] as const).flatMap(
      entry =>
        (['unavailable', 'failure', 'cancel'] as const).map(
          ending => [adapter, entry, ending] as const,
        ),
    ),
  ),
)(
  '%s releases a %s entry after %s and keeps the reopened reply ordinary',
  async (adapter, entry, ending) => {
    const fixture = await setup();
    const transport = stockConversationTemplateTransport(
      adapter,
      () => 'ordinary',
    );
    const { selection } = transport;
    jest
      .spyOn(providerSelectionStore, 'liveWitness')
      .mockReturnValue(() => true);
    const select = async () =>
      requireSelectedAi(await resolveSelectedAiProvider());
    const execution: ConversationExecutionAdapter = {
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => true,
      begin: async () => true,
      isActive: async () => true,
      end: jest.fn(),
      subscribe: () => () => {},
    };
    const ordinary: ConversationScreenProps['onSend'] = async (
      question,
      _history,
      signal,
      observer,
    ) => {
      await observer?.onRetentionCandidate?.(
        {
          question,
          answer: ordinaryAnswer,
          ...selection,
          sources: [],
          citations: [],
        },
        signal!,
      );
      return { status: 'answer', answer: ordinaryAnswer, citations: [] };
    };
    const authorize = jest.fn(async () => 'authorized' as const);
    const integration = createConversationSummaryIntegration({
      consent: { authorize },
      dependencies: {},
      loadData: async () => {
        throw new Error('The router must not read records');
      },
      selectedAi: select,
      registry: new LocalEvidenceReferenceRegistry(),
      diseaseRunner: jest.fn(),
      sendRagMessage: ordinary,
      loadSavedVisitQuestions: jest.fn(),
    });
    const first = jest.fn<
      ReturnType<ConversationScreenProps['onSend']>,
      Parameters<ConversationScreenProps['onSend']>
    >(async (_question, _history, signal) => {
      if (ending === 'unavailable') return { status: 'unavailable' };
      if (ending === 'failure')
        return { status: 'failure', kind: 'provider_unavailable' };
      await new Promise<void>(resolve => {
        if (signal?.aborted) resolve();
        else signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      return { status: 'failure', kind: 'cancelled' };
    });
    const options = {
      ...fixture.options,
      ...continuousSessionOption(
        select,
        async () => fixture.storage,
        captureNativeConversationSelectionWitness,
      ),
      execution,
    };
    const element = (prepared: boolean) => (
      <ConversationSessionsProvider options={options}>
        <ConversationScreen
          entryContext={
            prepared
              ? { intent: entry, entryKey: 'synthetic-prepared-report' }
              : undefined
          }
          onSend={(...args) =>
            args[0] === firstPrompt
              ? first(...args)
              : integration.sendRagMessage(...args)
          }
          onBack={jest.fn()}
          onOpenSource={jest.fn()}
        />
      </ConversationSessionsProvider>
    );
    let view = await render(element(true));
    try {
      await screen.findByTestId('rag-conversation-input');
      await submitVisitFixturePrompt(firstPrompt);
      await waitFor(() => expect(first).toHaveBeenCalledTimes(1));
      expect(first.mock.calls[0]?.[4]).toMatchObject({ intent: entry });
      if (ending === 'cancel')
        await fireEvent.press(
          await screen.findByTestId('rag-conversation-cancel'),
        );
      await waitFor(() =>
        expect(screen.queryByTestId('rag-conversation-cancel')).toBeNull(),
      );
      expect(await fixture.storage.listCompletionIdentities()).toHaveLength(0);
      await act(async () => {
        await submitVisitFixturePrompt(ordinaryPrompt);
      });
      await screen.findByText(ordinaryAnswer);
      expect(transport.proposals).toEqual([ordinaryPrompt]);
      const [identity] = await fixture.storage.listCompletionIdentities();
      const retained = await fixture.storage.read(identity!.messageId);
      expect(retained?.answer).toBe(ordinaryAnswer);
      expect(retained?.entryIntent).toBeUndefined();
      expect(retained?.dailyReport).toBeUndefined();
      await view.unmount();
      view = await render(element(false));
      await screen.findByTestId('rag-conversation-input');
      const reopened = await fixture.storage.read(identity!.messageId);
      expect(reopened?.answer).toBe(ordinaryAnswer);
      expect(reopened?.entryIntent).toBeUndefined();
      expect(transport.proposals).toEqual([ordinaryPrompt]);
    } finally {
      await view.unmount();
      jest.restoreAllMocks();
      fixture.store.dispose();
      fixture.close();
    }
  },
);
