import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/safeArea';
import {
  reportRoundTripData,
  seedReportObservation,
  reportRoundTripDependencies,
} from '../testSupport/dailyReportRoundTripData';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { expectReceivedAndReopened } from '../testSupport/dailyReportReceived';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { createAiFeatureServices } from '../featureServices';
import { apple } from '../testSupport/featureServiceFixtures';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import {
  providerSuccess,
  type LanguageModelExecutionOptions,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { giveDailyReportDatabase } from '../testSupport/dailyReportOpeners';

jest.mock('../openDailyReportDatabase');
jest.mock('../conversationNativeSelectionWitness', () => ({
  captureNativeConversationSelectionWitness: () => () => () => true,
}));

function held() {
  let release!: () => void;
  const done = new Promise<void>(resolve => {
    release = resolve;
  });
  return { done, release };
}

test('typed Daily request renders its report and preserves it after durable reopen', async () => {
  const lookup = held();
  const completion = held();
  const milestones: { stage: string; elapsed: number }[] = [];
  const started = performance.now();
  const mark = (stage: string) =>
    milestones.push({ stage, elapsed: performance.now() - started });
  const stages = () => milestones.map(item => item.stage);
  let acknowledge: (() => void) | undefined;
  const generate = jest.fn(
    async (
      request: LanguageModelRequest,
      options?: LanguageModelExecutionOptions,
    ) => {
      if (
        request.tools?.some(
          tool => tool.name === 'propose_conversation_template',
        )
      )
        return providerSuccess({
          text: '',
          toolCalls: [
            {
              id: 'proposal',
              name: 'propose_conversation_template',
              arguments: { intent: 'daily-report', urgency: 'not-urgent' },
            },
          ],
          finishReason: 'tool_calls' as const,
        });
      const message = request.messages.find(item => item.role === 'user');
      let facts: unknown;
      try {
        if (message?.role === 'user' && typeof message.content === 'string')
          facts = JSON.parse(message.content).facts;
      } catch {
        /* The optional opening is plain text. */
      }
      if (!Array.isArray(facts))
        return providerSuccess({
          text: '',
          toolCalls: [],
          finishReason: 'complete' as const,
        });
      mark('provider-dispatch');
      acknowledge = options?.onResponseStarted;
      await completion.done;
      mark('final-output');
      return providerSuccess({
        text: '{"type":"result","value":{"indexes":[0]}}',
        toolCalls: [],
        finishReason: 'complete' as const,
      });
    },
  );
  const provider = { ...apple.provider, generate, stream: undefined };
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(async database => {
    const repository = await seedReportObservation(database);
    giveDailyReportDatabase(database);
    const data = reportRoundTripData(database, repository);
    const dependencies = reportRoundTripDependencies(provider, data);
    return {
      services: createAiFeatureServices(consent, dependencies),
      dependencies,
      consent,
    };
  });
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
  });
  try {
    await feature.mount();

    const database = feature.database();
    jest.mocked(openDailyReportDatabase).mockImplementationOnce(async () => {
      mark('lookup-entered');
      await lookup.done;
      mark('lookup-unblocked');
      return database;
    });
    mark('tap');
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      '오늘 일일 보고서를 만들어 줘',
    );
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    await waitFor(() => expect(stages()).toEqual(['tap', 'lookup-entered']));
    const outgoing = () => screen.getByTestId('conversation-message-receipt');
    expect(outgoing()).toHaveTextContent(/전송 중/);
    expect(
      generate.mock.calls.filter(([request]) =>
        request.tools?.some(
          tool => tool.name === 'propose_conversation_template',
        ),
      ),
    ).toHaveLength(1);

    await act(async () => lookup.release());
    await waitFor(() => expect(acknowledge).toBeDefined());
    expect(stages()).toEqual([
      'tap',
      'lookup-entered',
      'lookup-unblocked',
      'provider-dispatch',
    ]);
    expect(outgoing()).toHaveTextContent(/전송 중/);
    expect(outgoing()).not.toHaveTextContent(/읽음/);

    await expectReceivedAndReopened({
      feature,
      generate,
      milestones,
      mark,
      acknowledge: () => acknowledge!(),
      release: completion.release,
    });
  } finally {
    lookup.release();
    completion.release();
    await feature.close();
  }
});
