import type { JsonValue } from '@orot/model-runtime';
import type { TaskResponderContract } from '@orot/agent-runtime';
import { utf8ByteLength } from '../aiFeatures/integration/evidenceUtils';
import { priorDialogue } from './priorDialogue';
import { isObject, priorMessages } from './taskHistory';
import { ragConversationTask, type GroundedRagAnswer } from './task';
import {
  freshConversationTask,
  freshPossibilityMeasuredEvidenceTask,
} from './freshConversationTask';
import type { RagConversationRunOptions } from './service';

// Project only whole recent dialogue entries. This is a deterministic wire-size
// bound, not a model tokenizer or a cap on stored history or source validation.
// It applies only to dialogue that no route budget admitted: dialogue chosen by
// the conversation context workflow already fits the on-device history budget,
// and cutting it again would drop admitted answers while the user-facing
// omission notice still describes the admitted set.
const dialogueBytes = 1536;

function recent<T>(items: readonly T[]): readonly T[] {
  let start = items.length;
  let remaining = dialogueBytes;
  while (start > 0) {
    const size = utf8ByteLength(JSON.stringify(items[start - 1])) + 1;
    if (size > remaining) break;
    remaining -= size;
    start--;
  }
  return items.slice(start);
}

function compactDialogue(
  context: JsonValue | undefined,
): JsonValue | undefined {
  if (!isObject(context) || context.priorDialogueBudgeted === true)
    return context;
  const history = priorMessages(context as JsonValue);
  const dialogue = priorDialogue(context as JsonValue);
  const recentHistory = recent(history);
  const recentDialogue = recent(dialogue);
  return {
    ...(context as { readonly [key: string]: JsonValue }),
    history: recentHistory.map(message => ({
      role: message.role,
      content: message.content,
    })),
    priorDialogue: recentDialogue.map(turn => ({
      question: turn.question,
      answer: turn.answer,
    })),
    priorDialogueOmitted:
      context.priorDialogueOmitted === true ||
      recentHistory.length < history.length ||
      recentDialogue.length < dialogue.length,
  };
}

// Only the optional presentation instructions are shorter. The response
// schema, admitted frames, validators, tool catalog and evidence are unchanged.
const compactFrameDescription =
  'Optional A2UI 1.0 presentation. Use [] when plain prose is best. Otherwise return an ordered array of JSON message strings, with version 1.0 and the same surfaceId orot:response:draft; create the surface before updating it. Use the basic catalog at https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json. Preserve the accepted answer verbatim and in reading order. Keep only app-supported frames, components and data bindings. An action must match the app-supplied action scope; never invent permissions, values or actions. If unsure, return [].';

export function compactOrdinaryTask(
  base: TaskResponderContract<GroundedRagAnswer>,
  taskVersion: '74' | '76' | '87',
): TaskResponderContract<GroundedRagAnswer> {
  return {
    ...base,
    taskVersion,
    createMessages(input) {
      return base.createMessages({
        ...input,
        context: compactDialogue(input.context),
      });
    },
    createResultSchema(input, jsonPrompt) {
      const schema =
        base.createResultSchema?.(input, jsonPrompt) ?? base.resultSchema;
      const properties = schema.properties;
      if (!isObject(properties)) return schema;
      const frames = properties.a2uiFrames;
      if (!isObject(frames) || typeof frames.description !== 'string')
        return schema;
      return {
        ...schema,
        properties: {
          ...properties,
          a2uiFrames: { ...frames, description: compactFrameDescription },
        },
      };
    },
  };
}

/** Keep any protected historical 74 input distinct from the new writing policy. */
export const compactOrdinaryConversationTask = compactOrdinaryTask(
  ragConversationTask,
  '74',
);
export const freshCompactOrdinaryConversationTask = compactOrdinaryTask(
  freshConversationTask,
  '76',
);

export function conversationTaskForRequest(options: RagConversationRunOptions) {
  if (
    options.entryIntent === 'possibilities' &&
    !options.photoEvidence?.length &&
    (options.explicitPossibilityChoice === true ||
      (options.authoredCurrentRequest === true &&
        options.typedPossibilityReport === true))
  )
    return freshPossibilityMeasuredEvidenceTask;
  return options.entryIntent === 'conversation' &&
    options.authoredCurrentRequest === true &&
    options.workflow.execution.remoteProcessing === false &&
    !options.photoEvidence?.length &&
    !options.targetVisitEvidence &&
    !options.dailyReportEvidence?.length &&
    !options.typedPossibilityReport &&
    !options.explicitPossibilityChoice &&
    !options.suppressA2UIPresentation
    ? freshCompactOrdinaryConversationTask
    : freshConversationTask;
}
