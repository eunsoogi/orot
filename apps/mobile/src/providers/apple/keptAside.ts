import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { lookupOnly, readLookup, toolCall } from './keptLookup';
import { appleConversationLines, appleTextContent } from './conversationLines';
import { responseFormatLines } from './responseFormatText';
import type { AppleNativeRequest, AppleNativeSchema } from './schema';
import { serializeAppleRequest } from './serializeRequest';

export interface KeptAside {
  /** The fixed instructions, which a session can read once for every turn. */
  readonly instructions: string;
  /** `known` is the position of these instructions in the session, if any. */
  wire(session: string, known: number): AppleNativeRequest;
  /** The common response, restored from the small guided form. */
  read(value: unknown, requestId: string): LanguageModelResponse | undefined;
}

const answered: LanguageModelResponse = {
  text: '',
  toolCalls: [],
  finishReason: 'complete',
};

/** The heading of one small task in a kept session. */
export const asideText = (instructions: string, index: number) =>
  `Separate task ${index + 1}, never a conversation answer. The conversation instructions, tools and response format do not apply to it:\n${instructions}`;

/** A small request of the same turn, such as the template choice. It carries no
 * conversation text and uses a guided form, because the kept session has
 * already read the JSON format of a conversation answer. */
export function keptAside(
  request: LanguageModelRequest,
  expectedReplies?: readonly string[],
): KeptAside | undefined {
  const tools = request.tools ?? [];
  const [tool] = tools;
  if (
    // The lookup of a stopped answer keeps the mark of the answer it replaces.
    (request.conversationPrefix && request.toolChoice !== 'required') ||
    request.responseFormat ||
    (tool && request.toolChoice !== 'required') ||
    request.messages.some(m => m.role !== 'system' && m.role !== 'user')
  )
    return;
  const wire = serializeAppleRequest(request);
  // One of several tools is a lookup the session already has declarations for.
  const lookup = tools.length > 1;
  const parameters = lookup
    ? lookupOnly(wire.nativeTools)
    : wire.nativeTools[0]?.parameters;
  // A choice between known replies needs no object around it, so it ends sooner.
  const choice = !tool && expectedReplies?.length ? expectedReplies : undefined;
  const schema: AppleNativeSchema =
    parameters ??
    (choice
      ? { kind: 'enum', name: 'ExpectedReply', values: choice }
      : {
          kind: 'object',
          name: 'SeparateReply',
          properties: [
            { name: 'reply', schema: { kind: 'string' }, optional: false },
          ],
        });
  const instructions = [
    ...request.messages.flatMap(message =>
      message.role === 'system' ? [appleTextContent(message.content)] : [],
    ),
    lookup
      ? 'Reply only with {"type":"lookup","tool":"<tool name>","arguments":{...}} for one declared tool.'
      : tool
        ? `Return only the arguments of ${tool.name} as JSON. ${tool.description ?? ''}`
        : choice
          ? `Reply only with ${choice.map(reply => JSON.stringify(reply)).join(' or ')}.`
          : 'Put the complete reply in the JSON field "reply".',
    ...(tool && !lookup ? responseFormatLines(schema) : []),
  ].join('\n');
  const input = appleConversationLines(request).map(line => line.text);
  return {
    instructions,
    wire: (session, known) => ({
      instructions: wire.instructions,
      prompt: [
        known < 0
          ? asideText(instructions, 0)
          : `Do only separate task ${known + 1} now, for this input:`,
        ...input,
      ].join('\n'),
      mode: 'structured',
      schema,
      toolNames: [],
      maxOutputTokens: request.maxOutputTokens,
      temperature: request.temperature,
      nativeTools: [],
      nativeToolChoice: 'auto',
      nativeToolCalls: [],
      nativeToolResults: [],
      keptAside: session,
    }),
    read(value, requestId) {
      if (choice)
        return typeof value === 'string' && choice.includes(value)
          ? { ...answered, text: value }
          : undefined;
      if (typeof value !== 'object' || value === null || Array.isArray(value))
        return;
      if (tool)
        return lookup
          ? readLookup(
              { ...answered, structuredOutput: value as never },
              requestId,
            )
          : toolCall(requestId, tool.name, value as Record<string, never>);
      const reply = (value as { reply?: unknown }).reply;
      return typeof reply === 'string'
        ? { ...answered, text: reply }
        : undefined;
    },
  };
}
