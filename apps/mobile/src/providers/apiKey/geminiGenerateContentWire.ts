import { declaredContextWindow } from '../selection/contextWindow';
import { providerFailure, type ToolCall } from '@orot/model-runtime';
import {
  nextLocalCallSuffix,
  rememberThoughtSignature,
} from './geminiThoughtSignatures';
import { buildGeminiDocumentRequest } from './apiKeyDocumentRequest';
import { createGeminiStreamDecoder } from './geminiStreamDecoder';
import type {
  ApiConnectionErrorKind,
  ApiKeyWireFormat,
} from './apiKeyProviderTypes';
import {
  classifyHttpStatus,
  completeResponse,
  isJsonObject,
  isRecord,
  isSafeModelId,
  malformed,
  usageFrom,
} from './wireJson';
import {
  geminiBaseUrl as baseUrl,
  geminiHeaders as headers,
  geminiLocalCallIdPrefix as localCallIdPrefix,
  geminiRequestBody as requestBody,
} from './geminiRequestBody';
/** Gemini API generateContent wire format; request construction is in geminiRequestBody.
 * Spec: https://ai.google.dev/api/generate-content
 * Models: https://ai.google.dev/api/models
 */
const blockedFinishReasons = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
]);

const statusKinds: Readonly<Record<string, ApiConnectionErrorKind>> = {
  UNAUTHENTICATED: 'invalid-key',
  authentication: 'invalid-key',
  PERMISSION_DENIED: 'permission',
  permission_denied: 'permission',
  RESOURCE_EXHAUSTED: 'rate-limited',
  rate_limit_exceeded: 'rate-limited',
  too_many_requests: 'rate-limited',
  quota_exceeded: 'quota',
  // Troubleshooting lists 400 FAILED_PRECONDITION for a project that needs billing
  // enabled, so the user is pointed at billing rather than at the request shape.
  FAILED_PRECONDITION: 'quota',
  failed_precondition: 'quota',
  UNAVAILABLE: 'unavailable',
  INTERNAL: 'unavailable',
  DEADLINE_EXCEEDED: 'unavailable',
};

/** Some invalid-key responses use HTTP 400 with an `API_KEY_INVALID` reason detail. */
function hasInvalidKeyReason(error: Record<string, unknown>): boolean {
  return (
    Array.isArray(error.details) &&
    error.details.some(
      detail => isRecord(detail) && detail.reason === 'API_KEY_INVALID',
    )
  );
}

// Each exact model lists Image under Inputs at https://aistudio.google.com/docs/models/<id>.
// Catalog membership and generateContent support are independently required.
const imageModels = new Set([
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
]);

export const geminiGenerateContentWire: ApiKeyWireFormat = {
  modelsRequest(apiKey, pageToken) {
    const query = pageToken
      ? `?pageSize=100&pageToken=${encodeURIComponent(pageToken)}`
      : '?pageSize=100';
    return {
      url: `${baseUrl}/models${query}`,
      method: 'GET',
      headers: headers(apiKey),
    };
  },
  parseModels(json) {
    if (!isRecord(json)) return null;
    if (json.models !== undefined && !Array.isArray(json.models)) return null;
    const entries: unknown[] = Array.isArray(json.models) ? json.models : [];
    const models = entries.flatMap(entry => {
      if (
        !isRecord(entry) ||
        typeof entry.name !== 'string' ||
        !entry.name.startsWith('models/') ||
        !Array.isArray(entry.supportedGenerationMethods) ||
        !entry.supportedGenerationMethods.includes('generateContent')
      )
        return [];
      const id = entry.name.slice('models/'.length);
      if (!isSafeModelId(id)) return [];
      const displayName =
        typeof entry.displayName === 'string' && entry.displayName.trim()
          ? entry.displayName.trim().slice(0, 200)
          : id;
      return [
        {
          id,
          displayName,
          ...declaredContextWindow(entry.inputTokenLimit),
          ...(imageModels.has(id) ? { directPhoto: true as const } : {}),
        },
      ];
    });
    return typeof json.nextPageToken === 'string' && json.nextPageToken
      ? { models, nextPageToken: json.nextPageToken }
      : { models };
  },
  generateRequest(apiKey, modelId, request) {
    return {
      url: `${baseUrl}/models/${encodeURIComponent(modelId)}:generateContent`,
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify(requestBody(request)),
    };
  },
  photoRequest(key, model, text, photos) {
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    const parts = [
      ...photos.map(data => ({ inlineData: { mimeType: 'image/jpeg', data } })),
      ...(text ? [{ text }] : []),
    ];
    return {
      url,
      method: 'POST',
      headers: headers(key),
      body: JSON.stringify({ contents: [{ role: 'user', parts }] }),
    };
  },
  documentRequest: (key, model, text, document) =>
    buildGeminiDocumentRequest(
      `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`,
      headers(key),
      text,
      document,
    ),
  stream: {
    request(apiKey, modelId, request) {
      return {
        url: `${baseUrl}/models/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse`,
        method: 'POST',
        headers: { ...headers(apiKey), accept: 'text/event-stream' },
        body: JSON.stringify(requestBody(request)),
      };
    },
    createDecoder: () =>
      createGeminiStreamDecoder(geminiGenerateContentWire.parseGenerate),
  },
  parseGenerate(json, request) {
    if (!isRecord(json))
      return malformed('Gemini returned an unrecognized response.');
    const blocked =
      isRecord(json.promptFeedback) && json.promptFeedback.blockReason;
    const candidate = Array.isArray(json.candidates)
      ? json.candidates[0]
      : undefined;
    const finish = isRecord(candidate) ? candidate.finishReason : undefined;
    if (
      blocked ||
      (typeof finish === 'string' && blockedFinishReasons.has(finish))
    )
      return providerFailure({
        code: 'safety_refusal',
        message: 'Gemini declined this request for safety.',
        retryable: false,
      });
    if (!isRecord(candidate) || !isRecord(candidate.content))
      return malformed('Gemini returned no candidate.');
    const parts = Array.isArray(candidate.content.parts)
      ? candidate.content.parts
      : [];
    let text = '';
    const toolCalls: ToolCall[] = [];
    for (const part of parts) {
      if (!isRecord(part)) return malformed('Gemini returned an invalid part.');
      if (part.thought === true) continue;
      if (typeof part.text === 'string') text += part.text;
      if (part.functionCall !== undefined) {
        const call = part.functionCall;
        if (
          !isRecord(call) ||
          typeof call.name !== 'string' ||
          (call.args !== undefined && !isJsonObject(call.args))
        )
          return malformed('Gemini returned an invalid function call.');
        const id =
          typeof call.id === 'string' && call.id
            ? call.id
            : `${localCallIdPrefix}${nextLocalCallSuffix()}`;
        if (typeof part.thoughtSignature === 'string' && part.thoughtSignature)
          rememberThoughtSignature(id, part.thoughtSignature);
        toolCalls.push({
          id,
          name: call.name,
          arguments: isJsonObject(call.args) ? call.args : {},
        });
      }
    }
    if (finish !== 'STOP' && finish !== 'MAX_TOKENS')
      return malformed('Gemini ended with an unsupported finish reason.');
    const usage = isRecord(json.usageMetadata)
      ? usageFrom(
          json.usageMetadata.promptTokenCount,
          json.usageMetadata.candidatesTokenCount,
          json.usageMetadata.totalTokenCount,
          json.usageMetadata.cachedContentTokenCount,
        )
      : undefined;
    return completeResponse(
      {
        text,
        toolCalls,
        finishReason:
          finish === 'MAX_TOKENS'
            ? 'length_limit'
            : toolCalls.length > 0
              ? 'tool_calls'
              : 'complete',
        ...(usage ? { usage } : {}),
      },
      request,
    );
  },
  classifyFailure(status, json) {
    const error =
      isRecord(json) && isRecord(json.error) ? json.error : undefined;
    if (error && hasInvalidKeyReason(error)) return 'invalid-key';
    const code =
      error && typeof error.status === 'string'
        ? error.status
        : error && typeof error.code === 'string'
          ? error.code
          : undefined;
    return (code && statusKinds[code]) || classifyHttpStatus(status);
  },
};
