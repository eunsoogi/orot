import { conversationToolIds } from '../conversationTools/conversationToolDeclarations';
import type { LocalActionTool } from '@orot/agent-runtime';
import type { LocalConversationMemoryScope } from '../storage/ordinaryConversationMemoryEnrollment';
import {
  validateAuthoredRoutineSpan,
  validateReplyPreferenceSpan,
} from './authoredReplyPreferenceSpan';

const empty = { items: [], coverage: [], conflicts: [] };
type Authored = { scope: LocalConversationMemoryScope; statement: string };

function pick(
  question: string,
  originalScope: LocalConversationMemoryScope | undefined,
  statement: string,
): Authored | undefined {
  if (originalScope)
    return statement === question
      ? { scope: originalScope, statement }
      : undefined;
  if (validateReplyPreferenceSpan(question, statement))
    return { scope: 'reply-preferences', statement };
  if (validateAuthoredRoutineSpan(question, statement))
    return { scope: 'authored-routine', statement };
}

/** The model nominates words the user already said, typed or spoken. Text that is
 * not exactly one complete statement of the current message is ignored, so no
 * model-authored text can become a note. Actual storage requires a separate
 * completed source. */
export function createOrdinaryMemorySidecar(input: {
  question: string;
  runId: string;
  originalScope?: LocalConversationMemoryScope;
  stage(witness: Authored, signal: AbortSignal): Promise<boolean>;
}): LocalActionTool {
  return {
    id: conversationToolIds.ordinaryMemory,
    version: '2',
    completion: 'host_sidecar',
    description:
      'Optionally nominate one directly stated, lasting reply preference or recurring non-sensitive practice from this current user message. Choose only when useful across future chats, without needing a remember command. Copy its exact complete sentence from the current message, word for word; if the entire message is the statement, copy the entire message. Use an empty string when nothing qualifies. Do not select questions, quotes, prior turns, sensitive records, or model inferences. An optional nomination is not a save receipt; give the normal answer and never claim it was saved.',
    inputSchema: {
      type: 'object',
      properties: { statement: { type: 'string', maxLength: 900 } },
      required: ['statement'],
      additionalProperties: false,
    },
    parseInput(value) {
      const statement =
        value &&
        typeof value === 'object' &&
        'statement' in value &&
        Object.keys(value).length === 1 &&
        typeof value.statement === 'string' &&
        value.statement.length <= 900
          ? value.statement
          : '';
      return { statement };
    },
    async authorize() {
      // This authorizes only an in-memory nomination, never the durable write.
      return true;
    },
    async execute({ input: choice, signal, operationRunId }) {
      const witness =
        operationRunId === input.runId &&
        !signal.aborted &&
        typeof choice.statement === 'string' &&
        pick(input.question, input.originalScope, choice.statement);
      const staged = witness && (await input.stage(witness, signal));
      return { ...empty, sidecarStatus: staged ? 'staged' : 'ignored' };
    },
  };
}
