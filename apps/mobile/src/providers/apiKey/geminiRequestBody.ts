import type {
  JsonObject,
  LanguageModelMessage,
  LanguageModelRequest,
} from '@orot/model-runtime';
import {
  isJsonObject,
  systemText,
  textContent,
  toolNamesById,
} from './wireJson';
import { geminiDocumentPart } from './apiKeyDocumentRequest';
import type { SelectedApiDocument } from './apiKeyProviderTypes';
import { thoughtSignatureFor } from './geminiThoughtSignatures';

/** Request construction for the Gemini API generateContent method, using an API key.
 * Spec: https://ai.google.dev/api/generate-content
 * Models: https://ai.google.dev/api/models
 * Auth header: https://ai.google.dev/gemini-api/docs/api-key
 * The key travels only in `x-goog-api-key`; the documented `?key=` query form is not
 * used so that URLs never carry a credential. */
export const geminiBaseUrl = 'https://generativelanguage.googleapis.com/v1beta';
/** Gemini call ids are optional. Ids this adapter invents carry this prefix and are
 * removed again before the result is sent back, so the API only sees its own ids. */
export const geminiLocalCallIdPrefix = 'orot-gemini-call-';

export function geminiHeaders(apiKey: string): Record<string, string> {
  return { 'x-goog-api-key': apiKey, 'content-type': 'application/json' };
}

type GeminiPart = Record<string, unknown>;
type GeminiContent = { role: 'user' | 'model'; parts: GeminiPart[] };

function remoteCallId(id: string) {
  return id.startsWith(geminiLocalCallIdPrefix) ? {} : { id };
}

/** Function responses must be objects; other JSON results are wrapped under `result`. */
function responseObject(result: unknown): JsonObject {
  return isJsonObject(result) ? result : ({ result } as JsonObject);
}

function toGeminiContents(
  messages: readonly LanguageModelMessage[],
): GeminiContent[] {
  const names = toolNamesById(messages);
  const contents: GeminiContent[] = [];
  const append = (role: GeminiContent['role'], parts: GeminiPart[]) => {
    if (parts.length === 0) return;
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else contents.push({ role, parts });
  };
  for (const message of messages) {
    if (message.role === 'system') continue;
    if (message.role === 'user') {
      append('user', [{ text: textContent(message.content) ?? '' }]);
    } else if (message.role === 'assistant') {
      append('model', [
        ...(message.content ? [{ text: message.content }] : []),
        ...(message.toolCalls ?? []).map(call => {
          const thoughtSignature = thoughtSignatureFor(call.id);
          return {
            functionCall: {
              ...remoteCallId(call.id),
              name: call.name,
              args: call.arguments,
            },
            ...(thoughtSignature ? { thoughtSignature } : {}),
          };
        }),
      ]);
    } else if (message.role === 'tool') {
      append('user', [
        {
          functionResponse: {
            ...remoteCallId(message.toolCallId),
            name: names.get(message.toolCallId) ?? '',
            response: responseObject(message.result),
          },
        },
      ]);
    }
  }
  return contents;
}

/** Shared native JSON format for text and independently authorized photo requests. */
export function geminiResponseConfig(
  format?: LanguageModelRequest['responseFormat'],
) {
  return format
    ? {
        responseMimeType: 'application/json',
        responseJsonSchema: format.schema,
      }
    : {};
}

export function geminiRequestBody(
  request: LanguageModelRequest,
  document?: SelectedApiDocument,
) {
  const contents = toGeminiContents(request.messages);
  if (document) {
    const part = geminiDocumentPart(document);
    if (contents[0]?.role === 'user') contents[0].parts.unshift(part);
    else contents.unshift({ role: 'user', parts: [part] });
  }
  const system = systemText(request.messages);
  const generationConfig = {
    ...(request.maxOutputTokens === undefined
      ? {}
      : { maxOutputTokens: request.maxOutputTokens }),
    ...(request.temperature === undefined
      ? {}
      : { temperature: request.temperature }),
    ...geminiResponseConfig(request.responseFormat),
  };
  return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    ...(request.tools?.length
      ? {
          tools: [
            {
              functionDeclarations: request.tools.map(tool => ({
                name: tool.name,
                // `description` is required for function declarations.
                description: tool.description ?? tool.name,
                parametersJsonSchema: tool.inputSchema,
              })),
            },
          ],
        }
      : {}),
    contents,
    // Selection changes independently of the eligible declarations above.
    ...(request.tools?.length && request.toolChoice
      ? {
          toolConfig: {
            functionCallingConfig: {
              mode: request.toolChoice === 'none' ? 'NONE' : 'ANY',
            },
          },
        }
      : {}),
    ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
  };
}
