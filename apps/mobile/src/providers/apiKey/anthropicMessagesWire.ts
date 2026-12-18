import { anthropicModelCapabilities } from './anthropicModelCapabilities';
import { declaredContextWindow } from '../selection/contextWindow';
import type { ToolCall } from '@orot/model-runtime';
import { providerFailure } from '@orot/model-runtime';
import type { ApiKeyWireFormat, ApiModelSummary } from './apiKeyProviderTypes';
import { parseCitedSearch } from './anthropicSearch';
import { createAnthropicStreamDecoder } from './anthropicStreamDecoder';
import { buildAnthropicDocumentRequest } from './apiKeyDocumentRequest';
import {
  anthropicRequestBody,
  anthropicResponseConfig,
} from './anthropicRequestBody';
import {
  classifyHttpStatus,
  completeResponse,
  isJsonObject,
  isRecord,
  isSafeModelId,
  malformed,
  splitInputUsageFrom,
} from './wireJson';

/** Anthropic Messages API wire format.
 * Spec: https://platform.claude.com/docs/en/api/messages
 * Versioning: https://platform.claude.com/docs/en/api/versioning
 * Errors: https://platform.claude.com/docs/en/api/errors
 * The overview lists `Authorization: Bearer <token>` as accepting "an access token or a
 * Developer API key" and calls `x-api-key` a "Legacy fallback". The version is the
 * newest in the version history, which "recommends using the latest API version";
 * that version removes `temperature`, so the descriptor does not offer it. */
const baseUrl = 'https://api.anthropic.com/v1';
export const anthropicApiVersion = '2026-10-21';

function headers(apiKey: string): Record<string, string> {
  return {
    authorization: `Bearer ${apiKey}`,
    'anthropic-version': anthropicApiVersion,
    'content-type': 'application/json',
  };
}

const finishReasons = {
  end_turn: 'complete',
  stop_sequence: 'complete',
  max_tokens: 'length_limit',
  model_context_window_exceeded: 'length_limit',
  tool_use: 'tool_calls',
} as const;

export const anthropicMessagesWire: ApiKeyWireFormat = {
  modelsRequest(apiKey, pageToken) {
    const query = pageToken
      ? `?limit=100&after_id=${encodeURIComponent(pageToken)}`
      : '?limit=100';
    return {
      url: `${baseUrl}/models${query}`,
      method: 'GET',
      headers: headers(apiKey),
    };
  },
  parseModels(json) {
    if (
      !isRecord(json) ||
      !Array.isArray(json.data) ||
      (json.has_more !== undefined && typeof json.has_more !== 'boolean') ||
      (json.has_more === undefined && json.last_id != null)
    )
      return null;
    // The catalog's lifecycle state is authoritative. An overdue date alone
    // cannot retire a deprecated model that this account can still call.
    const models = json.data.flatMap<ApiModelSummary>(entry =>
      isRecord(entry) &&
      entry.type === 'model' &&
      (entry.lifecycle === 'active' || entry.lifecycle === 'deprecated') &&
      isSafeModelId(entry.id)
        ? [
            {
              id: entry.id,
              lifecycle: entry.lifecycle,
              ...anthropicModelCapabilities(entry.capabilities),
              ...declaredContextWindow(entry.max_input_tokens),
              displayName:
                typeof entry.display_name === 'string' &&
                entry.display_name.trim()
                  ? entry.display_name.trim().slice(0, 200)
                  : entry.id,
            },
          ]
        : [],
    );
    if (json.has_more !== true) return { models };
    // A missing continuation must not look like a complete catalog.
    return isSafeModelId(json.last_id)
      ? { models, nextPageToken: json.last_id }
      : null;
  },
  generateRequest(apiKey, modelId, request) {
    return {
      url: `${baseUrl}/messages`,
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify(anthropicRequestBody(modelId, request)),
    };
  },
  photoRequest(key, model, text, photos, responseFormat) {
    return {
      url: baseUrl + '/messages',
      method: 'POST',
      headers: headers(key),
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        ...anthropicResponseConfig(responseFormat),
        messages: [
          {
            role: 'user',
            content: [
              ...photos.map(data => ({
                type: 'image',
                source: { type: 'base64', media_type: 'image/jpeg', data },
              })),
              ...(text ? [{ type: 'text', text }] : []),
            ],
          },
        ],
      }),
    };
  },
  documentRequest(key, model, text, document) {
    return buildAnthropicDocumentRequest(
      baseUrl + '/messages',
      headers(key),
      model,
      text,
      document,
    );
  },
  search: {
    request(key, model, query) {
      return {
        url: baseUrl + '/messages',
        method: 'POST',
        headers: headers(key),
        body: JSON.stringify({
          model,
          max_tokens: 2048,
          messages: [{ role: 'user', content: query }],
          tools: [
            { type: 'web_search_20250305', name: 'web_search', max_uses: 1 },
          ],
        }),
      };
    },
    parse: parseCitedSearch,
  },
  stream: {
    request(apiKey, modelId, request) {
      return {
        url: `${baseUrl}/messages`,
        method: 'POST',
        headers: { ...headers(apiKey), accept: 'text/event-stream' },
        body: JSON.stringify({
          ...anthropicRequestBody(modelId, request),
          stream: true,
        }),
      };
    },
    createDecoder: () =>
      createAnthropicStreamDecoder(anthropicMessagesWire.parseGenerate),
  },
  parseGenerate(json, request) {
    if (
      !isRecord(json) ||
      json.type !== 'message' ||
      !Array.isArray(json.content)
    )
      return malformed('Claude returned an unrecognized response.');
    if (json.stop_reason === 'refusal')
      return providerFailure({
        code: 'safety_refusal',
        message: 'Claude declined this request for safety.',
        retryable: false,
      });
    const finishReason =
      typeof json.stop_reason === 'string'
        ? finishReasons[json.stop_reason as keyof typeof finishReasons]
        : undefined;
    if (!finishReason)
      return malformed('Claude ended with an unknown stop reason.');
    let text = '';
    const toolCalls: ToolCall[] = [];
    for (const block of json.content) {
      if (!isRecord(block))
        return malformed('Claude returned an invalid block.');
      if (block.type === 'text' && typeof block.text === 'string')
        text += block.text;
      else if (block.type === 'tool_use') {
        if (
          typeof block.id !== 'string' ||
          typeof block.name !== 'string' ||
          !isJsonObject(block.input)
        )
          return malformed('Claude returned an invalid tool call.');
        toolCalls.push({
          id: block.id,
          name: block.name,
          arguments: block.input,
        });
      }
    }
    const usage = isRecord(json.usage)
      ? splitInputUsageFrom(json.usage)
      : undefined;
    return completeResponse(
      { text, toolCalls, finishReason, ...(usage ? { usage } : {}) },
      request,
    );
  },
  classifyFailure(status, json) {
    const error = isRecord(json) && isRecord(json.error) ? json.error : null;
    const message = error?.message;
    // Only the documented organization-scope rejection proves the missing
    // workspace selection. Other HTTP 400 responses retain their own meaning.
    if (
      status === 400 &&
      error?.type === 'invalid_request_error' &&
      typeof message === 'string' &&
      message.startsWith('This API key is not scoped to a workspace,') &&
      message.includes('must include the anthropic-workspace-id header')
    )
      return 'workspace-required';
    switch (error?.type) {
      case 'authentication_error':
        return 'invalid-key';
      case 'permission_error':
        return 'permission';
      case 'billing_error':
        return 'quota';
      case 'rate_limit_error':
        return 'rate-limited';
      case 'overloaded_error':
      case 'api_error':
      case 'timeout_error':
        return 'unavailable';
      default:
        return classifyHttpStatus(status);
    }
  },
};
