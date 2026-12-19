import { providerFailure, type ToolCall } from '@orot/model-runtime';
import { ApiConnectionError } from '../apiKey/apiKeyHttp';
import type { ApiKeyStreamWire } from '../apiKey/apiKeyProviderTypes';
import {
  completeResponse,
  isJsonObject,
  isRecord,
  textContent,
  usageFrom,
} from '../apiKey/wireJson';
import { incompleteResponsesFailure } from './openAiResponsesTerminal';
import { isResponsesCatalogModelId } from './openAiResponsesIdentity';

const endpoint = 'https://api.openai.com/v1/responses';
const invalid = () => new ApiConnectionError('invalid-request');
const bad = () => new ApiConnectionError('malformed');
const textLimit = 200_000;

/** A stateless public Responses exchange. Only local function definitions,
 * stock approved tool results and text can cross this transport. */
export const openAiResponsesTextWire: ApiKeyStreamWire = {
  request(key, model, request) {
    if (
      !isResponsesCatalogModelId(model) ||
      !/^[\x21-\x7e]{1,4096}$/u.test(key) ||
      (request.toolChoice === 'required' && !request.tools?.length)
    )
      throw invalid();
    const input: unknown[] = [];
    for (const message of request.messages) {
      if (message.role === 'tool') {
        if (!message.toolCallId) throw invalid();
        input.push({
          type: 'function_call_output',
          call_id: message.toolCallId,
          output: JSON.stringify(message.result),
        });
      } else if (message.role === 'assistant') {
        if (message.content)
          input.push({ role: 'assistant', content: message.content });
        for (const call of message.toolCalls ?? []) {
          if (!call.id || !call.name || !isJsonObject(call.arguments))
            throw invalid();
          input.push({
            type: 'function_call',
            call_id: call.id,
            name: call.name,
            arguments: JSON.stringify(call.arguments),
          });
        }
      } else {
        const content = textContent(message.content);
        if (content === null) throw invalid();
        input.push({ role: message.role, content });
      }
    }
    const tools = request.tools?.map(tool => {
      if (
        ('type' in tool && tool.type !== 'function') ||
        !tool.name ||
        !isJsonObject(tool.inputSchema)
      )
        throw invalid();
      return {
        type: 'function',
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
        strict: false,
      };
    });
    return {
      method: 'POST',
      url: endpoint,
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({
        model,
        input,
        store: false,
        stream: true,
        ...(tools?.length
          ? {
              tools,
              tool_choice: request.toolChoice,
              parallel_tool_calls: false,
            }
          : {}),
        ...(request.responseFormat
          ? {
              text: {
                format: {
                  type: 'json_schema',
                  name: request.responseFormat.name,
                  schema: request.responseFormat.schema,
                  strict: false,
                },
              },
            }
          : {}),
        max_output_tokens: request.maxOutputTokens,
      }),
    };
  },
  createDecoder() {
    let id: string | undefined;
    let done: Record<string, unknown> | undefined;
    let visible = 0;
    return {
      push(raw) {
        if (!isRecord(raw) || typeof raw.type !== 'string' || done) throw bad();
        if (raw.type === 'error' || raw.type === 'response.failed') throw bad();
        if (
          raw.type === 'response.created' ||
          raw.type === 'response.completed' ||
          raw.type === 'response.incomplete'
        ) {
          const response = raw.response;
          if (
            !isRecord(response) ||
            typeof response.id !== 'string' ||
            !response.id ||
            response.id.length > 256
          )
            throw bad();
          if (raw.type === 'response.created') {
            if (id) throw bad();
            id = response.id;
          } else {
            if (
              response.id !== id ||
              (raw.type === 'response.completed'
                ? response.status !== 'completed'
                : response.status !== 'incomplete')
            )
              throw bad();
            done = response;
          }
        }
        if (raw.type === 'response.output_text.delta') {
          if (!id || typeof raw.delta !== 'string') throw bad();
          visible += raw.delta.length;
          if (visible > textLimit) throw bad();
          return [raw.delta];
        }
        return [];
      },
      finish(request) {
        if (!done) return undefined;
        if (done.status === 'incomplete')
          return incompleteResponsesFailure(done);
        if (!Array.isArray(done.output) || done.output.length > 128)
          throw bad();
        const toolCalls: ToolCall[] = [];
        let unphasedText = '';
        let finalText: string | undefined;
        let textSize = 0;
        let refused = false;
        for (const item of done.output) {
          if (!isRecord(item)) throw bad();
          if (item.type === 'reasoning') continue;
          if (item.type === 'function_call') {
            if (
              item.status !== 'completed' ||
              typeof item.call_id !== 'string' ||
              !item.call_id ||
              typeof item.name !== 'string' ||
              !request.tools?.some(tool => tool.name === item.name) ||
              typeof item.arguments !== 'string' ||
              item.arguments.length > textLimit
            )
              throw bad();
            let args: unknown;
            try {
              args = JSON.parse(item.arguments);
            } catch {
              throw bad();
            }
            if (!isJsonObject(args)) throw bad();
            toolCalls.push({
              id: item.call_id,
              name: item.name,
              arguments: args,
            });
          } else if (
            item.type === 'message' &&
            item.role === 'assistant' &&
            item.status === 'completed' &&
            Array.isArray(item.content) &&
            item.content.length <= 128
          ) {
            const phase = item.phase;
            // Only one explicit final message can own the answer; commentary
            // is never part of it. Older models can omit the phase.
            if (phase === 'final_answer') {
              if (finalText !== undefined) throw bad();
              finalText = '';
            } else if (phase != null && phase !== 'commentary') throw bad();
            for (const part of item.content) {
              if (!isRecord(part)) throw bad();
              if (part.type === 'refusal') {
                if (typeof part.refusal !== 'string') throw bad();
                refused = true;
                continue;
              }
              if (part.type !== 'output_text' || typeof part.text !== 'string')
                throw bad();
              textSize += part.text.length;
              if (textSize > textLimit) throw bad();
              if (phase === 'final_answer')
                finalText = (finalText ?? '') + part.text;
              else if (phase !== 'commentary') unphasedText += part.text;
            }
          } else throw bad();
        }
        const text = finalText ?? unphasedText;
        // A typed refusal cannot be decoded as an answer or release a tool.
        if (refused && toolCalls.length) throw bad();
        if (refused)
          return providerFailure({
            code: 'safety_refusal',
            message: 'The selected model declined this request.',
            retryable: false,
          });
        if (!text.trim() && !toolCalls.length) throw bad();
        const usage = isRecord(done.usage) ? done.usage : undefined;
        const inputDetails = isRecord(usage?.input_tokens_details)
          ? usage?.input_tokens_details
          : undefined;
        return completeResponse(
          {
            text,
            toolCalls,
            finishReason: toolCalls.length ? 'tool_calls' : 'complete',
            usage: usageFrom(
              usage?.input_tokens,
              usage?.output_tokens,
              usage?.total_tokens,
              inputDetails?.cached_tokens,
            ),
          },
          request,
        );
      },
    };
  },
};
