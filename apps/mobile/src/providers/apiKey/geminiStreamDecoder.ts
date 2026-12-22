import type {
  ApiKeyStreamDecoder,
  ApiKeyWireFormat,
} from './apiKeyProviderTypes';
import { ApiConnectionError } from './apiKeyHttp';
import { isRecord } from './wireJson';

/** streamGenerateContent sends candidate parts incrementally and a finish reason.
 * The request leaves preview argument streaming disabled. Keep whole function
 * parts (including signatures) for the ordinary response parser at end of stream. */
export function createGeminiStreamDecoder(
  parse: ApiKeyWireFormat['parseGenerate'],
): ApiKeyStreamDecoder {
  const parts: Record<string, unknown>[] = [];
  let finishReason: string | undefined;
  let promptFeedback: unknown;
  let usageMetadata: unknown;

  return {
    push(event) {
      if (!isRecord(event)) throw new ApiConnectionError('malformed');
      if (event.promptFeedback !== undefined)
        promptFeedback = event.promptFeedback;
      if (event.usageMetadata !== undefined)
        usageMetadata = event.usageMetadata;
      // Usage can arrive after the candidate's final content frame.
      if (finishReason !== undefined) return [];
      const candidate = Array.isArray(event.candidates)
        ? event.candidates[0]
        : undefined;
      if (!isRecord(candidate)) return [];
      if (
        typeof candidate.finishReason === 'string' &&
        candidate.finishReason !== 'FINISH_REASON_UNSPECIFIED'
      )
        finishReason = candidate.finishReason;
      const content = candidate.content;
      if (!isRecord(content) || !Array.isArray(content.parts)) return [];
      const text: string[] = [];
      for (const part of content.parts) {
        if (!isRecord(part)) throw new ApiConnectionError('malformed');
        if (part.thought === true) continue;
        parts.push(part);
        if (typeof part.text === 'string') text.push(part.text);
      }
      return text;
    },
    progress(event) {
      const candidate =
        isRecord(event) && Array.isArray(event.candidates)
          ? event.candidates[0]
          : undefined;
      const frameParts =
        isRecord(candidate) &&
        isRecord(candidate.content) &&
        Array.isArray(candidate.content.parts)
          ? candidate.content.parts
          : [];
      let kind: 'reasoning' | 'tool_arguments' | undefined;
      for (const part of frameParts) {
        if (!isRecord(part)) continue;
        if (part.functionCall !== undefined) return 'tool_arguments';
        if (part.thought === true && (part.text || part.thoughtSignature))
          kind = 'reasoning';
      }
      return kind;
    },
    finish(request) {
      if (
        !finishReason &&
        !(isRecord(promptFeedback) && promptFeedback.blockReason)
      )
        return undefined;
      return parse(
        {
          candidates: [{ content: { parts }, finishReason }],
          promptFeedback,
          usageMetadata,
        },
        request,
      );
    },
  };
}
