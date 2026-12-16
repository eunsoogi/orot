import type {
  LanguageModelMessage,
  LanguageModelRequest,
} from '@orot/model-runtime';
import {
  anthropicStrictToolLimit,
  toAnthropicSchema,
} from './anthropicSchemaSubset';
import { systemText, textContent } from './wireJson';

/** `max_tokens` is required by the Messages API; this bound applies when the caller
 * leaves output length to the provider. */
const defaultMaxTokens = 4096;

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

export function anthropicRequestBody(
  modelId: string,
  request: LanguageModelRequest,
) {
  const system = systemText(request.messages);
  const messages = toAnthropicMessages(request.messages);
  const first = messages[0];
  // Every request that reaches this wire already passed the provider's
  // existing permission check. An ordered Conversation request with tools gets
  // one marker after tools + system and one after real history, by default.
  // No top-level auto marker, explicit TTL or marker on the current turn.
  // https://platform.claude.com/docs/en/build-with-claude/prompt-caching
  const cache =
    request.conversationPrefix &&
    request.tools?.length &&
    system &&
    first?.role === 'user' &&
    first.content[0]?.type === 'text';
  const cache_control = { type: 'ephemeral' };
  if (
    cache &&
    request.conversationPrefix?.hasHistory &&
    first.content.length > 1
  )
    first.content[0] = { ...first.content[0], cache_control };
  const strict = (request.tools?.length ?? 0) <= anthropicStrictToolLimit;
  return {
    model: modelId,
    // API version 2026-10-21: "The `temperature`, `top_p`, and `top_k` request
    // parameters are removed. A request that sends any of them returns a 400 error".
    ...(request.tools?.length
      ? {
          tools: request.tools.map(tool => ({
            name: tool.name,
            ...(tool.description ? { description: tool.description } : {}),
            input_schema: toAnthropicSchema(tool.inputSchema),
            ...(strict ? { strict: true } : {}),
          })),
        }
      : {}),
    ...(system
      ? {
          system: cache
            ? [{ type: 'text', text: system, cache_control }]
            : system,
        }
      : {}),
    messages,
    max_tokens: request.maxOutputTokens ?? defaultMaxTokens,
    // Required selection is enforced at parse time because some models reject
    // forced calls. A budget stop uses the supported explicit prohibition.
    // https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools
    ...(request.tools?.length
      ? {
          tool_choice: {
            type: request.toolChoice === 'none' ? 'none' : 'auto',
          },
        }
      : {}),
    ...(request.responseFormat
      ? {
          output_config: {
            format: {
              type: 'json_schema',
              schema: toAnthropicSchema(request.responseFormat.schema),
            },
          },
        }
      : {}),
  };
}
