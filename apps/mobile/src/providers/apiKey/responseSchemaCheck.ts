import type {
  LanguageModelRequest,
  LanguageModelResponse,
  ProviderResult,
} from '@orot/model-runtime';
import { providerFailure } from '@orot/model-runtime';
import { jsonSchemaViolation } from './jsonSchemaValidation';
import { malformed } from './wireJson';

/** Every vendor response is checked against the caller's original schemas, including
 * constraints a wire format had to drop before sending, so feature code only receives
 * output that satisfies what it asked for. Messages never quote model output. */
export function checkResponseSchemas(
  result: ProviderResult<LanguageModelResponse>,
  request: LanguageModelRequest,
): ProviderResult<LanguageModelResponse> {
  if (!result.ok) return result;
  const { structuredOutput, toolCalls } = result.value;
  if (
    request.responseFormat &&
    structuredOutput !== undefined &&
    jsonSchemaViolation(structuredOutput, request.responseFormat.schema)
  )
    return malformed('The model output does not match the requested schema.');
  for (const call of toolCalls) {
    const tool = request.tools?.find(item => item.name === call.name);
    if (tool && jsonSchemaViolation(call.arguments, tool.inputSchema)) {
      const message = 'The model tool input does not match its schema.';
      return result.value.finishReason === 'tool_calls' &&
        toolCalls.length === 1
        ? providerFailure({
            code: 'malformed_response',
            message,
            retryable: false,
            rejectedToolSchema: tool.name,
          })
        : malformed(message);
    }
  }
  return result;
}
