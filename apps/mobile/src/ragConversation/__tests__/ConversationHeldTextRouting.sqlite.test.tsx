import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import type { LanguageModelResponse } from '@orot/model-runtime';
import { ConversationScreen } from '../ConversationScreen';
import { ConversationSessionsProvider } from '../ConversationSessionsContext';
import type {
  ConversationExecutionAdapter,
  ConversationExecutionEvent,
} from '../conversationExecutionLease';
import { setup } from '../testSupport/continuousSessionFixture';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { createConversationSummaryIntegration } from '../../aiFeatures/integration/conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { createAppleSelectionOption } from '../../providers/selection/options';

jest.mock('../ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));

test.each([
  'admitted',
  'admitted-return-before-proposal',
  'no-grant',
  'lost-native',
  'selection',
  'locked',
  'typed',
  'left-route',
] as const)(
  'a held proposal does not discard an exact admitted ordinary composer request solely on background: %s',
  async mode => {
    const oldPhase = AppState.currentState;
    AppState.currentState = 'active';
    const f = await setup();
    const returnsBeforeProposal = mode === 'admitted-return-before-proposal';
    type Adapter = ConversationExecutionAdapter;
    const listeners = new Set<(value: ConversationExecutionEvent) => void>();
    let phase: ReturnType<NonNullable<Adapter['currentPhase']>> = 'active';
    let protectedNow = true;
    let selection = true;
    let route = true;
    const emit = (event: ConversationExecutionEvent) => {
      for (const receive of listeners) receive(event);
    };
    const nativeCurrent = jest.fn(
      async (_id: string) => mode !== 'lost-native',
    );
    const execution: Adapter = {
      bridgeAvailable: true,
      currentPhase: () => phase,
      protectedDataAvailable: async () => protectedNow,
      begin: async () => true,
      isActive: async () => true,
      isContinuedWorkCurrent: nativeCurrent,
      end: jest.fn(),
      work(id, active) {
        if (active && mode !== 'no-grant') {
          emit({
            kind: 'continued',
            requestId: id,
            state: 'continued-granted',
          });
        }
      },
      subscribe(receive) {
        listeners.add(receive);
        return () => {
          listeners.delete(receive);
        };
      },
    };
    let release!: (response: LanguageModelResponse) => void;
    let dispatched!: () => void;
    const dispatch = new Promise<void>(resolve => {
      dispatched = resolve;
    });
    const generate = jest.fn(
      () =>
        new Promise<LanguageModelResponse>(resolve => {
          release = resolve;
          dispatched();
        }),
    );
    const provider = new AppleFoundationModelsProvider({
      getAvailability: async () => ({ status: 'available' }),
      generate,
      async *stream() {
        throw new Error('Unexpected proposal transport');
      },
      cancel: jest.fn(),
    });
    const option = { ...createAppleSelectionOption('available'), provider };
    const selected = {
      status: 'ready' as const,
      selection: { providerId: provider.id, modelId: option.modelId },
      provider,
      modelId: option.modelId,
      option,
      remoteProcessing: false,
      recipient: 'Synthetic on-device',
    };
    const response = 'Synthetic final reply';
    const ordinary = jest.fn(async (question, _history, signal, observer) => {
      await observer?.onRetentionCandidate?.(
        {
          question,
          answer: response,
          providerId: provider.id,
          modelId: option.modelId,
          sources: [],
          citations: [],
        },
        signal!,
      );
      return { status: 'answer' as const, answer: response, citations: [] };
    }) satisfies jest.MockedFunction<
      ReturnType<typeof createConversationSummaryIntegration>['sendRagMessage']
    >;
    const prepareVisit = jest.fn(ordinary);
    const app = createConversationSummaryIntegration({
      consent: { authorize: jest.fn(async () => 'renewal_required') },
      dependencies: {},
      loadData: jest.fn(async () => {
        throw new Error('No protected source access in the synthetic proposal');
      }),
      selectedAi: async () => selected,
      registry: new LocalEvidenceReferenceRegistry(),
      diseaseRunner: jest.fn(),
      sendRagMessage: ordinary,
      loadSavedVisitQuestions: jest.fn(),
    });
    const options = {
      ...f.options,
      ...continuousSessionOption(
        async () => selected,
        async () => f.storage,
        () => id => (id === provider.id ? () => selection : null),
      ),
      execution,
    };
    function Entry() {
      const current = useConversationVisibility(
        () => route,
        false,
        false,
        true,
      );
      return (
        <ConversationScreen
          onSend={app.sendRagMessage}
          prepareVisitQuestions={prepareVisit}
          isEntryCurrent={current}
          onOpenSource={() => undefined}
          onBack={() => undefined}
        />
      );
    }
    const tree = (
      <ConversationSessionsProvider options={options}>
        <Entry />
      </ConversationSessionsProvider>
    );
    const view = await render(tree);
    try {
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        '합성 질문',
      );
      await fireEvent.press(screen.getByTestId('rag-conversation-send'));
      await dispatch;
      await act(async () => {
        if (mode === 'selection') selection = false;
        if (mode === 'left-route') route = false;
        if (mode === 'locked') {
          protectedNow = false;
          emit({ kind: 'protectedData', available: false });
        }
        phase = 'background';
        AppState.currentState = 'background';
        emit({ kind: 'phase' });
      });
      if (returnsBeforeProposal) {
        // The proposal is still held when the native bridge repeats its return
        // notifications. Reactivation must keep the original turn pending.
        expect(ordinary).not.toHaveBeenCalled();
        expect(await f.storage.listCompletionIdentities()).toEqual([]);
        await act(() => {
          phase = 'active';
          AppState.currentState = 'active';
          emit({ kind: 'phase' });
          emit({ kind: 'foreground' });
          emit({ kind: 'foreground' });
        });
        expect(ordinary).not.toHaveBeenCalled();
      }
      await act(() => {
        release({
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'synthetic',
              name: 'propose_conversation_template',
              arguments: {
                intent: mode === 'typed' ? 'visit-questions' : 'ordinary',
              },
            },
          ],
        });
      });
      if (mode === 'admitted' || returnsBeforeProposal) {
        await waitFor(async () => {
          expect(await f.storage.listCompletionIdentities()).toHaveLength(1);
        });
        if (!returnsBeforeProposal) {
          expect(nativeCurrent).toHaveBeenCalled();
          await act(() => {
            phase = 'active';
            AppState.currentState = 'active';
            emit({ kind: 'foreground' });
          });
        }
        await view.rerender({ ...tree });
        // This host does not run the native text-height measurement. The
        // mounted transcript must own the exact persisted reply on return.
        expect(await screen.findByText(response)).toBeOnTheScreen();
        expect(ordinary).toHaveBeenCalledTimes(1);
        expect(await f.storage.listCompletionIdentities()).toHaveLength(1);
      } else {
        await waitFor(() => expect(execution.end).toHaveBeenCalledTimes(1));
        expect(ordinary).not.toHaveBeenCalled();
        expect(await f.storage.listCompletionIdentities()).toEqual([]);
      }
      expect(prepareVisit).not.toHaveBeenCalled();
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      AppState.currentState = oldPhase;
      await view.unmount();
      f.close();
    }
  },
);
