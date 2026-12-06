import type {
  LanguageModelMessage,
  LanguageModelRequest,
  ToolCall,
} from '@orot/model-runtime';
import { providerFailure } from '@orot/model-runtime';
import type { ApiKeyWireFormat } from './apiKeyProviderTypes';
import {
  classifyHttpStatus,
  completeResponse,
  isJsonObject,
  isRecord,
  isSafeModelId,
  malformed,
  systemText,
  textContent,
  usageFrom,
} from './wireJson';

/** Anthropic Messages API wire format.
 * Spec: https://platform.claude.com/docs/en/api/messages
 * Versioning: https://platform.claude.com/docs/en/api/versioning
 * Errors: https://platform.claude.com/docs/en/api/errors
 * The pinned `2023-06-01` version is listed in the official version history; a newer
 * version would change response shapes this parser depends on, so it is not implied. */
const baseUrl = 'https://api.anthropic.com/v1';
export const anthropicApiVersion = '2023-06-01';
/** `max_tokens` is required by the Messages API; this bound applies when the caller
 * leaves output length to the provider. */
const defaultMaxTokens = 4096;

function headers(apiKey: string): Record<string, string> {
  return {
    'x-api-key': apiKey,
    'anthropic-version': anthropicApiVersion,
    'content-type': 'application/json',
  };
}

type AnthropicBlock = Record<string, unknown>;
type AnthropicMessage = {
  role: 'user' | 'assistant';
  content: AnthropicBlock[];
};

function resultText(result: unknown): string {
  return typeof result === 'string' ? result : JSON.stringify(result);
}

/** Tool results travel as `tool_result` blocks in a user turn; consecutive results are
 * merged so the conversation keeps the user/assistant alternation the API expects. */
function toAnthropicMessages(
  messages: readonly LanguageModelMessage[],
): AnthropicMessage[] {
  const converted: AnthropicMessage[] = [];
  const append = (role: AnthropicMessage['role'], blocks: AnthropicBlock[]) => {
    // An empty assistant turn has no valid representation; it carries no data.
    if (blocks.length === 0) return;
    const last = converted[converted.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else converted.push({ role, content: blocks });
  };
  for (const message of messages) {
    if (message.role === 'system') continue;
    if (message.role === 'user') {
      append('user', [
        { type: 'text', text: textContent(message.content) ?? '' },
      ]);
    } else if (message.role === 'assistant') {
      const blocks: AnthropicBlock[] = message.content
        ? [{ type: 'text', text: message.content }]
        : [];
      for (const call of message.toolCalls ?? [])
        blocks.push({
          type: 'tool_use',
          id: call.id,
          name: call.name,
          input: call.arguments,
        });
      append('assistant', blocks);
    } else if (message.role === 'tool') {
      append('user', [
        {
          type: 'tool_result',
          tool_use_id: message.toolCallId,
          content: resultText(message.result),
        },
      ]);
    }
  }
  return converted;
}

function requestBody(modelId: string, request: LanguageModelRequest) {
  const system = systemText(request.messages);
  return {
    model: modelId,
    max_tokens: request.maxOutputTokens ?? defaultMaxTokens,
    ...(system ? { system } : {}),
    messages: toAnthropicMessages(request.messages),
    ...(request.temperature === undefined
      ? {}
      : { temperature: request.temperature }),
    ...(request.tools?.length
      ? {
          tools: request.tools.map(tool => ({
            name: tool.name,
            ...(tool.description ? { description: tool.description } : {}),
            input_schema: tool.inputSchema,
          })),
          // `any` forces one of the supplied tools, matching the shared `required` choice.
          ...(request.toolChoice === 'required'
            ? { tool_choice: { type: 'any' } }
            : {}),
        }
      : {}),
    ...(request.responseFormat
      ? {
          output_config: {
            format: {
              type: 'json_schema',
              schema: request.responseFormat.schema,
            },
          },
        }
      : {}),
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
    if (!isRecord(json) || !Array.isArray(json.data)) return null;
    const models = json.data.flatMap(entry =>
      isRecord(entry) && isSafeModelId(entry.id)
        ? [
            {
              id: entry.id,
              displayName:
                typeof entry.display_name === 'string' &&
                entry.display_name.trim()
                  ? entry.display_name.trim().slice(0, 200)
                  : entry.id,
            },
          ]
        : [],
    );
    const next =
      json.has_more === true && typeof json.last_id === 'string'
        ? json.last_id
        : undefined;
    return next ? { models, nextPageToken: next } : { models };
  },
  generateRequest(apiKey, modelId, request) {
    return {
      url: `${baseUrl}/messages`,
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify(requestBody(modelId, request)),
    };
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
      ? usageFrom(json.usage.input_tokens, json.usage.output_tokens)
      : undefined;
    return completeResponse(
      { text, toolCalls, finishReason, ...(usage ? { usage } : {}) },
      Boolean(request.responseFormat),
    );
  },
  classifyFailure(status, json) {
    const type =
      isRecord(json) && isRecord(json.error) ? json.error.type : undefined;
    switch (type) {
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
