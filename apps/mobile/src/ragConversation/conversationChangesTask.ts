import type {
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import {
  changeFields,
  readProposedChange,
} from '../conversationTools/changeDeclaration';
import { maxConversationChanges } from '../memory/conversationChangeLimit';
import {
  proposedConversationChange,
  type ProposedConversationChange,
} from '../memory/conversationChangeText';
import type { RagConversationRunOptions } from './service';
import type { GroundedRagAnswer } from './task';
import { isObject } from './taskHistory';

type Task = TaskResponderContract<GroundedRagAnswer>;

// Saved work replays the exact text it was sent with, so this has its own
// identity on top of whichever task it extends.
const earlierSuffix = '-changes';
const boundedSuffix = '-changes-v2';
const suffix = '-changes-v3';
const endings = [suffix, boundedSuffix, earlierSuffix] as const;
const field = 'changes';
// Fields of earlier versions that kept one narrow kind of statement.
const replaced = [
  'rememberCurrentStatement',
  'authoredMemorySpan',
  'replyPreferenceSpan',
  'authoredRoutineSpan',
];

/** What to keep, change or remove, for every model. It is part of the answer
 * itself, so it costs no request, and the app alone decides about each entry.
 * The text never varies, so it stays inside a provider's reusable prefix. */
const earlierGuidance =
  'In changes, keep lasting facts the user states about themselves (conditions, allergies, medicines, family history, surgery, preferences, habits, plans) without being asked, one entry each. If a stored fact changed, use change, or forget when nothing replaces it. Do the same at once when they ask to correct or remove an item that they name or that was just shown or used. If they ask to remember without a fact, use what they said earlier. If you find none, ask. If several items fit, name them, ask which one and leave changes empty. If the records hold a fact, say so and do not copy it. Keep facts about friends only when asked. Never keep questions, guesses, secrets, or what you or a source said. The app reports the result, so never claim it in the answer.';

export const changesGuidance =
  "In changes, keep lasting user facts without asking, one per entry (health, family history, preferences, habits, plans). Change or forget changed facts and named requests. For an unclear reference or several matches, ask which in the reply and leave changes empty. When they name it, apply their earlier statement. To remember on request, use their own earlier words or ask. Skip facts in records, questions, guesses, secrets and others' words. Keep friends' facts only on request. The app reports results; never claim them.";

/** Only what the person wrote or said themselves can lead to a change. */
export function takesChanges(options: RagConversationRunOptions) {
  return (
    (options.entryIntent ?? 'conversation') === 'conversation' &&
    !options.typedPossibilityReport &&
    !options.explicitPossibilityChoice &&
    !options.photoEvidence?.length &&
    !options.workflow.photoInput
  );
}

function proposal(
  value: unknown,
  input: TaskResponderInput,
): ProposedConversationChange | undefined {
  const fields = readProposedChange(value);
  const evidence =
    fields &&
    input.evidence.items.find(({ evidenceId }) => evidenceId === fields.target);
  return (
    fields &&
    proposedConversationChange(
      fields,
      evidence && {
        ids: [evidence.sourceId, evidence.evidenceId],
        content: evidence.content,
      },
    )
  );
}

export function withConversationChanges(
  task: Task,
  ending: (typeof endings)[number] = suffix,
): Task {
  const bounded = ending !== suffix;
  const guidance = ending === earlierSuffix ? earlierGuidance : changesGuidance;
  return {
    ...task,
    taskVersion: task.taskVersion + ending,
    systemPrompt: `${task.systemPrompt} ${guidance}`,
    createResultSchema(input, jsonPrompt) {
      const schema =
        task.createResultSchema?.(input, jsonPrompt) ?? task.resultSchema;
      if (!isObject(schema.properties)) return schema;
      return {
        ...schema,
        properties: {
          ...Object.fromEntries(
            Object.entries(schema.properties).filter(
              ([name]) => !replaced.includes(name),
            ),
          ),
          [field]: {
            type: 'array',
            // New answers are accepted before the stored-change limit applies.
            ...(bounded && { maxItems: maxConversationChanges }),
            items: changeFields,
          },
        },
      } as JsonObject;
    },
    validateResult(value, input, citations) {
      if (!isObject(value) || !(field in value))
        return task.validateResult(value, input, citations);
      const { [field]: proposed, ...answer } = value;
      const validated = task.validateResult(
        answer as Parameters<Task['validateResult']>[0],
        input,
        citations,
      );
      if (
        validated.status !== 'valid' ||
        validated.value.answerKind === 'prior_output' ||
        !Array.isArray(proposed)
      )
        return validated;
      // A malformed entry never makes a good answer invalid.
      const entries = bounded
        ? proposed.slice(0, maxConversationChanges)
        : proposed;
      const changes = entries.flatMap(entry => proposal(entry, input) ?? []);
      return changes.length
        ? { ...validated, value: { ...validated.value, changes } }
        : validated;
    },
  };
}

/** The version under this text, or undefined for a task sent without it. */
export function versionUnderChanges(version: string) {
  const ending = endings.find(value => version.endsWith(value));
  return ending && version.slice(0, -ending.length);
}

export function restoreUnderChanges(
  version: string,
  restore: (version: string) => Task | undefined,
): Task | undefined {
  const ending = endings.find(value => version.endsWith(value));
  if (!ending) return undefined;
  const task = restore(version.slice(0, -ending.length));
  return task && withConversationChanges(task, ending);
}
