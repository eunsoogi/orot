import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/safeArea';
import { mountedHealthSummary } from '../testSupport/mountedHealthSummary';
import { fireEvent, screen, within } from '@testing-library/react-native';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import {
  selectedSummaryFixtureReply,
  summaryFixtureReady,
} from '../testSupport/healthSummarySelectionReply';
import { window } from '../testSupport/healthContextPersistenceFixture';
import { t } from '../../../i18n';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';

jest.mock('../conversationNativeSelectionWitness', () => ({
  captureNativeConversationSelectionWitness: () => () => () => true,
}));

test('typed Health Summary makes one validated answer and retains the template after reopen', async () => {
  let finalCalls = 0;
  let opening = 0;
  const generate = jest.fn(async (request: LanguageModelRequest) => {
    if (
      request.tools?.some(tool => tool.name === 'propose_conversation_template')
    )
      return providerSuccess({
        text: '',
        toolCalls: [
          {
            id: 'proposal',
            name: 'propose_conversation_template',
            arguments: { intent: 'health-summary' },
          },
        ],
        finishReason: 'tool_calls' as const,
      });
    const ready = summaryFixtureReady(request);
    const response = ready ?? selectedSummaryFixtureReply(request);
    if (response) {
      if (!ready) finalCalls++;
      return providerSuccess({
        text: JSON.stringify(response),
        structuredOutput: response,
        toolCalls: [],
        finishReason: 'complete' as const,
      });
    }
    if (request.tools?.some(tool => tool.name === 'local-health-context'))
      return providerSuccess({
        text: '',
        toolCalls: [
          {
            id: 'health-context-call',
            name: 'local-health-context',
            arguments: { window, topics: ['measurements'] },
          },
        ],
        finishReason: 'tool_calls' as const,
      });
    return providerSuccess({
      text: opening++ % 2 ? 'ALLOW' : '기록을 확인할게요.',
      toolCalls: [],
      finishReason: 'complete' as const,
    });
  });
  const feature = await mountedHealthSummary(generate);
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
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      '건강 기록을 요약해 줘',
    );
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    const title = t('ragConversation.conversation.healthSummary.title');
    expect(
      within(await screen.findByTestId('health-summary-card')).getByText(title),
    ).toBeVisible();

    expect(
      generate.mock.calls.filter(([request]) =>
        request.tools?.some(
          tool => tool.name === 'propose_conversation_template',
        ),
      ),
    ).toHaveLength(1);
    expect(finalCalls).toBe(1);
    const period = screen.getByTestId('health-summary-period').props.children;
    expect(typeof period).toBe('string');
    expect(period).toContain(window.fromInclusive);
    const attempts = generate.mock.calls.length;
    expect(await feature.storage().listCompletionIdentities()).toHaveLength(1);
    await feature.reopen();
    expect(
      within(await screen.findByTestId('health-summary-card')).getByText(title),
    ).toBeVisible();

    expect(screen.getByTestId('health-summary-period').props.children).toEqual(
      period,
    );
    expect(generate).toHaveBeenCalledTimes(attempts);
  } finally {
    await feature.close();
  }
});
