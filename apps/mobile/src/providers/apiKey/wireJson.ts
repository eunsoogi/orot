import type {
  JsonObject,
  JsonValue,
  LanguageModelInputPart,
  LanguageModelMessage,
  LanguageModelRequest,
  LanguageModelResponse,
  ProviderResult,
} from '@orot/model-runtime';
import { providerFailure, providerSuccess } from '@orot/model-runtime';

/** Shared, vendor-neutral helpers for parsing untrusted JSON from remote model APIs. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isJsonObject(value: unknown): value is JsonObject {
  return isRecord(value);
}

/** Model identifiers are path segments in some vendor URLs, so only a conservative
 * character set is accepted. This also rejects path traversal and query injection. */
export function isSafeModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(value);
}

/** Only text parts are sent; image or audio parts are rejected before they reach a
 * request builder, because image transfer is outside this connection's consent scope. */
export function textContent(
  content: string | readonly LanguageModelInputPart[],
): string | null {
  if (typeof content === 'string') return content;
  const parts: string[] = [];
  for (const part of content) {
    if (part.type !== 'text') return null;
    parts.push(part.text);
  }
  return parts.join('\n');
}

export function hasNonTextInput(
  messages: readonly LanguageModelMessage[],
): boolean {
  return messages.some(
    message =>
      (message.role === 'user' || message.role === 'system') &&
      textContent(message.content) === null,
  );
}

/** Tool results in the shared contract carry only a call id; vendors that address a
 * result by function name need the name from the assistant turn that requested it. */
export function toolNamesById(
  messages: readonly LanguageModelMessage[],
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const call of message.toolCalls ?? []) names.set(call.id, call.name);
  }
  return names;
}

export function systemText(
  messages: readonly LanguageModelMessage[],
): string | undefined {
  const parts = messages
    .filter(message => message.role === 'system')
    .map(message =>
      message.role === 'system' ? (textContent(message.content) ?? '') : '',
    );
  return parts.length > 0 ? parts.join('\n\n') : undefined;
}

/** Structured output arrives as JSON text; a malformed document is a provider error,
 * never a partially trusted object. */
export function completeResponse(
  response: Omit<LanguageModelResponse, 'structuredOutput'>,
  request: LanguageModelRequest,
): ProviderResult<LanguageModelResponse> {
  // The required call is a shared request contract, even when the vendor
  // only supports auto selection on its wire. Never expose the ungrounded text.
  if (request.toolChoice === 'required' && response.toolCalls.length === 0)
    return response.finishReason === 'complete'
      ? providerFailure({
          code: 'required_tool_missing',
          message: 'The model did not call a required tool.',
          retryable: false,
        })
      : malformed('The model did not complete the required tool call.');
  if (!request.responseFormat || response.finishReason !== 'complete')
    return providerSuccess(response);
  try {
    const structuredOutput = JSON.parse(response.text) as JsonValue;
    return providerSuccess({ ...response, structuredOutput });
  } catch {
    return malformed('The model returned invalid structured output.');
  }
}

export function malformed<T = never>(message: string): ProviderResult<T> {
  return providerFailure({
    code: 'malformed_response',
    message,
    retryable: false,
  });
}

export function usageFrom(
  input: unknown,
  output: unknown,
  total?: unknown,
): LanguageModelResponse['usage'] {
  if (
    typeof input !== 'number' ||
    typeof output !== 'number' ||
    !Number.isFinite(input) ||
    !Number.isFinite(output)
  )
    return undefined;
  const reported =
    typeof total === 'number' && Number.isFinite(total)
      ? total
      : input + output;
  return { inputTokens: input, outputTokens: output, totalTokens: reported };
}

/** Error categories shared by vendor HTTP status codes; vendors refine them only
 * where their documented error bodies distinguish further. */
export function classifyHttpStatus(status: number) {
  if (status === 401) return 'invalid-key' as const;
  if (status === 403) return 'permission' as const;
  if (status === 402) return 'quota' as const;
  if (status === 429) return 'rate-limited' as const;
  if (status === 400 || status === 404 || status === 413)
    return 'invalid-request' as const;
  return 'unavailable' as const;
}
