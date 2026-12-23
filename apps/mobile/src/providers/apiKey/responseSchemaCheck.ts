import type {
  LanguageModelRequest,
  LanguageModelResponse,
  ProviderResult,
} from '@orot/model-runtime';
import { providerFailure } from '@orot/model-runtime';
import { jsonSchemaViolation } from './jsonSchemaValidation';
import { isJsonObject, malformed } from './wireJson';

/** Bind only the actual remote request for one app-owned possibility report.
 * The witness is not part of the authorized JSON, serialized wire or checkpoint. */
const possibilityCompletions = new WeakSet<LanguageModelRequest>();

export function bindPossibilityCompletion(request: LanguageModelRequest) {
  if (!request.responseFormat) return request;
  const bound = { ...request };
  possibilityCompletions.add(bound);
  return bound;
}

function withoutRedundantPossibilityCompletion(
  result: ProviderResult<LanguageModelResponse>,
  request: LanguageModelRequest,
): ProviderResult<LanguageModelResponse> {
  if (
    !possibilityCompletions.has(request) ||
    !result.ok ||
    result.value.finishReason !== 'complete' ||
    result.value.toolCalls.length
  )
    return result;
  const envelope = result.value.structuredOutput;
  if (!isJsonObject(envelope) || envelope.type !== 'result') return result;
  const body = envelope.value;
  if (
    !isJsonObject(body) ||
    body.answerKind !== 'grounded' ||
    !Object.hasOwn(body, 'completion') ||
    body.completion !== 'complete'
  )
    return result;
  const value = { ...body };
  delete value.completion;
  // This old no-op marker adds no fact or source. The unmodified original
  // schema still checks all remaining terminal fields, before clinical validation.
  return {
    ...result,
    value: { ...result.value, structuredOutput: { ...envelope, value } },
  };
}

/** Every vendor response is checked against the caller's original schemas, including
 * constraints a wire format had to drop before sending, so feature code only receives
 * output that satisfies what it asked for. Messages never quote model output. */
export function checkResponseSchemas(
  incoming: ProviderResult<LanguageModelResponse>,
  request: LanguageModelRequest,
): ProviderResult<LanguageModelResponse> {
  const result = withoutRedundantPossibilityCompletion(incoming, request);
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
      // Keep the refused call for the runtime's one local correction. It is
      // never run, logged or sent on.
      return result.value.finishReason === 'tool_calls'
        ? providerFailure({
            code: 'malformed_response',
            message,
            retryable: false,
            rejectedToolCall: call,
          })
        : malformed(message);
    }
  }
  return result;
}
