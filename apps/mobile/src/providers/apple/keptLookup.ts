import type {
  LanguageModelRequest,
  LanguageModelResponse,
  ToolCall,
  ToolDefinition,
} from '@orot/model-runtime';
import { withShortTexts } from './responseFormatText';
import type { AppleNativeRequest, AppleNativeSchema } from './schema';

type NativeTools = AppleNativeRequest['nativeTools'];

/** How a kept session asks for evidence. The SDK reports no reused input for its
 * own tool calls and ends the response to make one, so a kept session chooses
 * between an answer and a lookup in one guided reply. The declared tools, their
 * argument schemas and the runtime's own validation stay the same. */
export const lookupRule =
  'type: "result" or "lookup". Use "result" for greetings, thanks, feelings, plans, small talk and everything the current evidence already answers. Use "lookup" only when the question asks for records, measurements, medicines, schedules or publications that the current evidence does not hold: {"type":"lookup","tool":"<tool name>","arguments":{...}}. The app runs that tool and asks the same question again with its result. Never repeat a lookup that already returned, and never state such facts from memory.';

/** Tools this turn may still use. The local model can repeat one lookup, with the
 * same arguments and the same empty result, until the turn's budget is spent. A
 * second identical call therefore ends that tool for the turn. Another call with
 * other arguments, such as a corrected one, stays possible. */
export function usefulTools(
  tools: NativeTools,
  messages: LanguageModelRequest['messages'],
): NativeTools {
  const calls = messages.flatMap(message =>
    message.role === 'assistant'
      ? (message.toolCalls ?? []).map(call => ({
          name: call.name,
          key: JSON.stringify([call.name, call.arguments]),
        }))
      : [],
  );
  const repeated = new Set(
    calls
      .filter(({ key }, index) =>
        calls.slice(0, index).some(earlier => earlier.key === key),
      )
      .map(({ name }) => name),
  );
  return tools.filter(({ name }) => !repeated.has(name));
}

/** The answer schema, or one lookup with exactly one tool's arguments. */
export function answerOrLookup(
  answer: AppleNativeSchema,
  tools: NativeTools,
): AppleNativeSchema {
  if (!tools.length) return answer;
  return {
    kind: 'union',
    name: 'AnswerOrLookup',
    choices: [answer, ...lookupChoices(tools)],
  };
}

export function lookupOnly(tools: NativeTools): AppleNativeSchema {
  return { kind: 'union', name: 'Lookup', choices: lookupChoices(tools) };
}

function lookupChoices(tools: NativeTools): AppleNativeSchema[] {
  return tools.map((tool, index) => ({
    kind: 'object',
    name: `Lookup${index + 1}`,
    properties: [
      { name: 'type', schema: only(`LookupType${index + 1}`, 'lookup') },
      { name: 'tool', schema: only(`LookupTool${index + 1}`, tool.name) },
      { name: 'arguments', schema: withShortTexts(tool.parameters, true) },
    ].map(property => ({ ...property, optional: false })),
  }));
}

const only = (name: string, value: string): AppleNativeSchema => ({
  kind: 'enum',
  name,
  values: [value],
});

/** The common tool-call response for a lookup reply; any other reply unchanged. */
export function readLookup(
  response: LanguageModelResponse,
  requestId: string,
): LanguageModelResponse {
  const value = object(response.structuredOutput);
  if (value?.type !== 'lookup') return response;
  const args = object(value.arguments);
  if (typeof value.tool !== 'string' || !args)
    throw Object.assign(new Error('Invalid lookup reply.'), {
      code: 'GENERATION_FAILED',
    });
  return toolCall(requestId, value.tool, args as ToolCall['arguments']);
}

export function toolCall(
  requestId: string,
  name: ToolDefinition['name'],
  args: ToolCall['arguments'],
): LanguageModelResponse {
  return {
    text: '',
    toolCalls: [{ id: `${requestId}-tool-0`, name, arguments: args }],
    finishReason: 'tool_calls',
  };
}

/** A growing reply is answer text only once its type is written as a result. */
export function isAnswerText(text: string): boolean {
  try {
    const value = object(JSON.parse(text));
    return typeof value?.type !== 'string'
      ? Object.keys(value ?? {}).some(name => name !== 'type')
      : value.type === 'result';
  } catch {
    return false;
  }
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
