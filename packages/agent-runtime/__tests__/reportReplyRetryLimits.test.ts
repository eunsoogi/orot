import { providerFailure, providerSuccess, type LanguageModelProvider } from '@orot/model-runtime';
import { runMultiAgentWorkflow } from '../src';
import { run } from './lookupAnswerFixture';
import { boundedSearchFixture } from './multiAgent-standard-search-fixtures';

test('a run that already retried does not retry a later stalled reply', async () => {
  const { options, search } = boundedSearchFixture(true);
  const [tool] = options.tools;
  let requests = 0;
  const provider = {
    ...options.provider,
    capabilities: {
      ...options.provider.capabilities,
      streaming: true,
      lookupAnswerWatchdog: { firstProgressMs: 120_000, progressGapMs: 30_000 },
    },
    async *stream() {
      requests += 1;
      // Stalled opening reply, its one retry that reads, then another stalled reply.
      if (requests % 2) {
        yield providerFailure({
          code: 'response_stalled' as const,
          message: 'private',
          retryable: false,
        });
        return;
      }
      const toolCall = {
        id: `read-${requests}`,
        name: tool!.id,
        arguments: { query: `synthetic ${requests}` },
      };
      yield providerSuccess({ type: 'tool_call' as const, toolCall });
      yield providerSuccess({
        type: 'completed' as const,
        response: { text: '', toolCalls: [toolCall], finishReason: 'tool_calls' as const },
      });
    },
  } as LanguageModelProvider;
  const result = await runMultiAgentWorkflow({
    ...options,
    provider,
    execution: {
      ...options.execution,
      budget: { ...options.execution.budget, executionLimits: 'unbounded' },
    },
    task: { ...options.task, nativeEvidenceProgress: 'until_unchanged' },
  });
  expect(result).toMatchObject({ status: 'unavailable', providerErrorCode: 'response_stalled' });
  expect(search).toHaveBeenCalledTimes(1);
  expect(requests).toBe(3);
});

test('changed records end the run before a retry is announced', async () => {
  const { result, watched, timeline } = run({ report: true, stale: true, preview: true });
  expect(await result).toMatchObject({ status: 'stale_evidence', checkpoint: { modelCalls: 2 } });
  expect(watched).toHaveLength(1);
  // Only the report itself was announced, not another request.
  expect(timeline.filter((entry) => entry === 'progress:revised_response')).toHaveLength(1);
});

test('the screen is cleared again when the second reply stalls too', async () => {
  const { result, watched, timeline } = run({
    report: true,
    preview: true,
    codes: ['response_stalled', 'response_stalled'],
  });
  expect(await result).toMatchObject({ providerErrorCode: 'response_stalled' });
  expect(watched).toHaveLength(2);
  // Nothing of the stopped reply stays on the screen behind the failure.
  expect(timeline.slice(-3)).toEqual(['started:', 'progress:revised_response', 'started:']);
});
