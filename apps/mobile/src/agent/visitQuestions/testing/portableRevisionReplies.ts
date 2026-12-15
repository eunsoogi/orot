import {
  providerSuccess,
  type LanguageModelResponse,
  type JsonValue,
} from '@orot/model-runtime';
import { periodWindow } from './healthContextFixture';

export function complete(structuredOutput: JsonValue) {
  return providerSuccess<LanguageModelResponse>({
    text: '',
    structuredOutput,
    toolCalls: [],
    finishReason: 'complete',
  });
}
export function lookup(id: string, topic: string) {
  return providerSuccess<LanguageModelResponse>({
    text: '',
    toolCalls: [
      {
        id,
        name: 'local-health-context',
        arguments: {
          topics: [topic],
          period: { mode: 'explicit', window: periodWindow },
        },
      },
    ],
    finishReason: 'tool_calls',
  });
}
