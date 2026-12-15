import '../../../../test-support/mocks/safeArea';
import { mountedHealthSummary } from '../testSupport/mountedHealthSummary';
import { fireEvent, screen, within } from '@testing-library/react-native';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { selectedSummaryFixtureReply } from '../testSupport/healthSummarySelectionReply';
import { window } from '../testSupport/healthContextPersistenceFixture';
import { t } from '../../../i18n';

test('real Health Summary shortcut makes one validated answer and retains the template after reopen', async () => {
  let finalCalls = 0;
  let opening = 0;
  const generate = jest.fn(async (request: LanguageModelRequest) => {
    // The bounded workflow can offer reads while asking only for readiness.
    if (request.responseFormat?.name === 'revision_finalization_decision')
      return providerSuccess({
        text: '{"decision":"ready_to_finalize"}',
        structuredOutput: { decision: 'ready_to_finalize' },
        toolCalls: [],
        finishReason: 'complete' as const,
      });
    const response = selectedSummaryFixtureReply(request);
    if (response) {
      finalCalls++;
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
  try {
    await feature.mount();
    await fireEvent.press(
      screen.getByTestId('conversation-open-health-summary'),
    );
    const title = t('ragConversation.conversation.healthSummary.title');
    expect(
      within(await screen.findByTestId('health-summary-card')).getByText(title),
    ).toBeVisible();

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
