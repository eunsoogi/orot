import type {
  LanguageModelMessage,
  LanguageModelRequest,
} from '@orot/model-runtime';
import {
  anthropicStrictToolLimit,
  toAnthropicSchema,
} from './anthropicSchemaSubset';
import { anthropicDocumentBlock } from './apiKeyDocumentRequest';
import type { SelectedApiDocument } from './apiKeyProviderTypes';
import { systemText, textContent } from './wireJson';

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

/** Shared native JSON format for text and independently authorized photo requests. */
export function anthropicResponseConfig(
  format?: LanguageModelRequest['responseFormat'],
) {
  return format
    ? {
        output_config: {
          format: {
            type: 'json_schema',
            schema: toAnthropicSchema(format.schema),
          },
        },
      }
    : {};
}

export function anthropicRequestBody(
  modelId: string,
  request: LanguageModelRequest,
  document?: SelectedApiDocument,
) {
  // Messages requires max_tokens. The selected adapter resolves it before
  // reaching this pure wire builder, using the exact model's declaration.
  if (request.maxOutputTokens === undefined)
    throw new Error('Missing declared Messages output maximum.');
  const system = systemText(request.messages);
  const messages = toAnthropicMessages(request.messages);
  const first = messages[0];
  // Every request that reaches this wire already passed the provider's
  // existing permission check. An ordered Conversation request with tools gets
  // one marker after tools + system and, with history, markers on its last two
  // history blocks, by default (at most 3 of the 4 allowed). History is one
  // block per earlier exchange in append order, so the last block of turn N is
  // the second-to-last of turn N+1: the next turn reads turn N's history at the
  // same boundary and writes its own. A continuation in the same turn repeats
  // every block. No top-level auto marker, explicit TTL or marker on the
  // current turn.
  // https://platform.claude.com/docs/en/build-with-claude/prompt-caching
  const prefix = request.conversationPrefix;
  // A request with an attached original asks for no vendor cache at all.
  const cache =
    !document &&
    prefix &&
    request.tools?.length &&
    system &&
    first?.role === 'user' &&
    first.content[0]?.type === 'text';
  const cache_control = { type: 'ephemeral' };
  const history = prefix?.hasHistory ? (prefix.historyBlocks ?? 1) : 0;
  // Only text blocks that precede the current turn can be marked.
  if (
    cache &&
    history > 0 &&
    first.content.length > history &&
    first.content.slice(0, history).every(block => block.type === 'text')
  )
    for (const at of [history - 2, history - 1].filter(index => index >= 0))
      first.content[at] = { ...first.content[at]!, cache_control };
  if (document) {
    const block = anthropicDocumentBlock(document);
    if (first?.role === 'user') first.content.unshift(block);
    else messages.unshift({ role: 'user', content: [block] });
  }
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
    max_tokens: request.maxOutputTokens,
    // Required selection is enforced at parse time because some models reject
    // forced calls. A budget stop uses the supported explicit prohibition.
    // https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools
    ...(request.tools?.length
      ? {
          // The runtime runs one lookup per reply. Claude may otherwise request
          // several at once. `none` has no such field.
          // https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use
          tool_choice:
            request.toolChoice === 'none'
              ? { type: 'none' }
              : { type: 'auto', disable_parallel_tool_use: true },
        }
      : {}),
    ...anthropicResponseConfig(request.responseFormat),
  };
}
