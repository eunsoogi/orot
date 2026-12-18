import {
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelResponse,
  type JsonValue,
} from '@orot/model-runtime';
import {
  ANALYSIS_CONTEXT_TOKENS,
  DEFAULT_MULTI_AGENT_BUDGET,
  estimatedTextTokens,
  fitsAnalysisContext,
} from '@orot/agent-runtime';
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

const fitsWithClosedPrompt = 'correction-fits-with-prior-answer';
const nearLimitPriorAnswer = '!'.repeat(1700);

/** Differentiate next-request admission from the responder's separate raw payload cap. */
export function malformedCorrection(mode: string) {
  const overBudget = mode === 'correction-over-budget';
  const value = overBudget
    ? '!'.repeat(ANALYSIS_CONTEXT_TOKENS)
    : mode === fitsWithClosedPrompt
      ? nearLimitPriorAnswer
      : undefined;
  const rejected = {
    type: 'result',
    citations: null,
    ...(value === undefined ? {} : { value }),
  };
  if (overBudget) {
    // The prior answer alone exhausts the estimate, independent of prompt wording.
    expect(estimatedTextTokens(value!)).toBeGreaterThanOrEqual(
      ANALYSIS_CONTEXT_TOKENS,
    );
    expect(JSON.stringify(rejected).length).toBeLessThan(
      DEFAULT_MULTI_AGENT_BUDGET.maxPayloadBytes,
    );
  }
  return complete(rejected);
}

/** The shorter closed prompt can admit the earlier fixture without dropping its untrusted context. */
export function expectFittingCorrection(
  mode: string,
  request: LanguageModelRequest,
) {
  if (mode !== fitsWithClosedPrompt) return;
  expect(fitsAnalysisContext(request, ANALYSIS_CONTEXT_TOKENS)).toBe(true);
  expect(
    request.messages.some(
      message =>
        message.role === 'assistant' &&
        typeof message.content === 'string' &&
        JSON.parse(message.content).value === nearLimitPriorAnswer,
    ),
  ).toBe(true);
}
