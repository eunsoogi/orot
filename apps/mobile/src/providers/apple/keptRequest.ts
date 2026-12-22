import type { LanguageModelRequest } from '@orot/model-runtime';
import { appleConversationLines } from './conversationLines';
import {
  historyInput,
  historyRule,
  standingInput,
  standingText,
  turnInput,
  type StandingInput,
} from './keptInput';
import { answerOrLookup, lookupRule, otherTools } from './keptLookup';
import {
  responseExample,
  responseFormatLines,
  withoutUnused,
  withBriefGuidance,
  withoutLayout,
} from './responseFormatText';
import type { AppleNativeRequest, AppleNativeSchema } from './schema';
import { serializeAppleRequest } from './serializeRequest';

/** What a kept session reads once, after its instructions and tools. */
export interface KeptBase {
  readonly format: readonly string[];
  readonly standing: StandingInput;
  /** Instructions of the small requests that run beside every turn. */
  readonly asides: readonly string[];
}

/** Why one question is asked a second time. `smaller` follows a full window and
 * `other` a reply that only repeated a lookup. */
export type KeptRetry = 'smaller' | 'other';

export const hasEvidence = ({ messages }: LanguageModelRequest) =>
  messages.some(message => message.role === 'tool');

export interface KeptAnswer {
  /** Saved earlier exchanges in append order, exactly as the request has them. */
  readonly history: readonly string[];
  /** The instructions and tool declarations of the session. */
  readonly identity: string;
  readonly base: Omit<KeptBase, 'asides'>;
  /** Undefined when the session read something that no longer applies. */
  wire(session: string, base: KeptBase): AppleNativeRequest | undefined;
}

const formatHeading =
  'Response format of every conversation answer (JSON fields):';
/** Everyday replies without optional fields. One keeps the model from padding
 * its JSON with blank output; more keep it from filling every optional field. */
const examples = [
  ['안녕하세요.', '안녕하세요. 반가워요.'],
  ['고마워요.', '도움이 되었다니 다행이에요.'],
  ['오늘은 조금 피곤하네요.', '오늘 하루 고생 많으셨어요.'],
] as const;
const formatChange =
  'For this answer the response format also has these fields:';

/** Split one complete Conversation request into what its session already read
 * and what is new. The recorded request stays the complete one. */
export function keptAnswer(
  complete: LanguageModelRequest,
  unusedReplyFields: readonly string[] = [],
  again?: KeptRetry,
): KeptAnswer | undefined {
  // Evidence that filled the window fits without the tool declarations. The
  // next turn reads them again, because this session's identity has none.
  const request =
    again === 'smaller' && hasEvidence(complete)
      ? { ...complete, tools: undefined, toolChoice: undefined }
      : complete;
  const prefix = request.conversationPrefix;
  if (!prefix || !request.responseFormat || request.toolChoice === 'required')
    return;
  // Declarations stay in the session even when this answer may not use them.
  const wire = serializeAppleRequest({ ...request, toolChoice: undefined });
  if (!wire.nativeResponseSchema) return;
  const schema = withBriefGuidance(wire.nativeResponseSchema);
  const blocks = prefix.hasHistory ? (prefix.historyBlocks ?? 1) : 0;
  const end = request.messages.flatMap((message, index) =>
    message.role === 'system' ? [] : [index],
  )[blocks];
  if (end === undefined) return;
  const lines = appleConversationLines(request);
  const history = lines.filter(l => l.message < end).map(l => l.text);
  const turn = lines.filter(l => l.message >= end).map(l => l.text);
  const formatLines = [
    ...responseFormatLines(schema),
    ...(wire.nativeTools.length ? [lookupRule] : []),
  ];
  return {
    history,
    identity: JSON.stringify([wire.instructions, wire.nativeTools]),
    base: { format: formatLines, standing: standingInput(turn) },
    wire(session, base) {
      const input = turnInput(turn, base.standing);
      if (!input) return;
      const tools =
        request.toolChoice === 'none'
          ? []
          : again === 'other'
            ? otherTools(wire.nativeTools, request)
            : wire.nativeTools;
      const replySchema = (answer: AppleNativeSchema) =>
        answerOrLookup(withoutUnused(answer, unusedReplyFields), tools);
      const added = formatLines.filter(line => !base.format.includes(line));
      return {
        ...wire,
        nativeResponseSchema: replySchema(schema),
        // The prompt already has the lookup and its result as text.
        nativeToolCalls: [],
        nativeToolResults: [],
        prompt: [
          ...input,
          ...(added.length ? [formatChange, ...added] : []),
        ].join('\n'),
        kept: {
          session,
          base: [
            formatHeading,
            ...base.format,
            ...standingText(base.standing),
            ...base.asides,
            historyRule,
          ].join('\n'),
          examples: examples.map(([question, answer]) => [
            question,
            JSON.stringify(responseExample(schema, answer)),
          ]),
          history: history.flatMap(historyInput),
          retrySchema: replySchema(
            withBriefGuidance(withoutLayout(wire.nativeResponseSchema!)),
          ),
        },
      };
    },
  };
}
