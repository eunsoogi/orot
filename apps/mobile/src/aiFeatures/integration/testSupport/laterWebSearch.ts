import {
  providerFailure,
  providerSuccess,
  type LanguageModelRequest,
  type ProviderError,
} from '@orot/model-runtime';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import type { PossibilityApp } from './possibilityServiceFixture';

export const failedWebSearch = (
  code: ProviderError['code'] = 'internal_error',
  connectivity?: ProviderError['connectivity'],
) =>
  providerFailure({
    code,
    message: 'synthetic',
    retryable: false,
    ...(connectivity ? { connectivity } : {}),
  });

export const citedWebSearch = () =>
  providerSuccess({
    text: 'Synthetic cited web explanation.',
    callCount: 1,
    citations: [{ title: 'Synthetic', url: 'https://example.org/1' }],
  });

/** The model asks for these sources, one at a time, and then answers. */
export function askBeforeAnswer(
  app: PossibilityApp,
  tools: readonly (keyof typeof conversationToolIds)[],
) {
  const answer = app.generate.getMockImplementation()!;
  const queue = [...tools];
  app.generate.mockImplementation(async (request: LanguageModelRequest) => {
    const tool = queue.shift();
    if (!tool) return answer(request);
    return providerSuccess({
      text: '',
      finishReason: 'tool_calls' as const,
      toolCalls: [
        {
          id: `later-${tool}`,
          name: conversationToolIds[tool],
          arguments: { topics: ['sleep'] },
        },
      ],
    });
  });
}

/** One more web search, which fails, comes before the answer. */
export function failLaterWebSearch(
  app: PossibilityApp,
  failure = failedWebSearch(),
) {
  app.search.mockResolvedValue(failure);
  askBeforeAnswer(app, ['web']);
}
