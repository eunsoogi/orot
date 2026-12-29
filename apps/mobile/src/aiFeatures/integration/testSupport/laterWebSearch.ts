import {
  providerFailure,
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import type { PossibilityApp } from './possibilityServiceFixture';

export const failedWebSearch = () =>
  providerFailure({
    code: 'internal_error',
    message: 'synthetic',
    retryable: false,
  });

export const citedWebSearch = () =>
  providerSuccess({
    text: 'Synthetic cited web explanation.',
    callCount: 1,
    citations: [{ title: 'Synthetic', url: 'https://example.org/1' }],
  });

/** The model asks for one more web search, which fails, and then answers. */
export function failLaterWebSearch(app: PossibilityApp) {
  const answer = app.generate.getMockImplementation()!;
  let asked = false;
  app.search.mockResolvedValue(failedWebSearch());
  app.generate.mockImplementation(async (request: LanguageModelRequest) => {
    if (asked) return answer(request);
    asked = true;
    return providerSuccess({
      text: '',
      finishReason: 'tool_calls' as const,
      toolCalls: [
        {
          id: 'later-search',
          name: conversationToolIds.web,
          arguments: { topics: ['sleep'] },
        },
      ],
    });
  });
}
