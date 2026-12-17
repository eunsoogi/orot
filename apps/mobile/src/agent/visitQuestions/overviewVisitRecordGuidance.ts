import { UNSUPPORTED_QUESTION_FACTS_REASON } from './taskValidation';
import type {
  EvidenceBatch,
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type { VisitQuestionTaskResult } from './taskContract';
import { asQuestionObject } from './questionShape';
import { visitQuestionEvidenceIdentityKey } from './evidenceAliases';

type VisitTask = TaskResponderContract<VisitQuestionTaskResult>;

const koreanQuestionForm =
  'Each questionText is one short, natural Korean question written in Hangul, more than one and at most 300 characters after trimming, ending in exactly one question mark.';

function seedAvailable(input: TaskResponderInput, seed: EvidenceBatch) {
  if (input.evidence.conflicts.length) return false;
  const keys = new Set(
    input.evidence.items.map(visitQuestionEvidenceIdentityKey),
  );
  return seed.items.some(
    item =>
      item.sourceKind === 'personal_record' &&
      keys.has(visitQuestionEvidenceIdentityKey(item)),
  );
}

function visitNeedsMixed(input: TaskResponderInput) {
  return input.evidence.coverage.some(
    row =>
      row.unavailable ||
      row.gaps.length ||
      (row.truncated &&
        !(
          row.sourceKind !== 'external_medical' &&
          row.selectionMethod === 'ranked_retrieval'
        )),
  );
}

function groundedInstructions(input: TaskResponderInput, seed: EvidenceBatch) {
  if (!seedAvailable(input, seed)) return undefined;
  const partial = visitNeedsMixed(input);
  const live = new Set(
    input.evidence.items.map(visitQuestionEvidenceIdentityKey),
  );
  const aliases = seed.items
    .filter(
      item =>
        item.sourceKind === 'personal_record' &&
        live.has(visitQuestionEvidenceIdentityKey(item)),
    )
    .map(item => item.evidenceId);
  return [
    'Direct Overview: return suggestions now, not needs_clarification or an all-clarification list.',
    'Write at least one distinct confirmed_fact clinician question about a meaningful decision supported by the supplied health observation. Put one of these exact displayed evidence IDs in its evidenceIds: ' +
      aliases.join(', ') +
      '.',
    partial
      ? 'Also select at least one currently allowed app-owned clarification using the unchanged schema; do not present it as a fact.'
      : 'Return confirmed_fact questions only; do not return generic app clarification choices when the current coverage is sufficient.',
    koreanQuestionForm,
    'Prefer words, not numbers, in both questionText and rationale. Mention a date or measurement only if essential and copied verbatim with its full unit from the same cited item. Never treat a count, code, total, bound or metadata as a measurement. Keep exact citations; no unsupported claims.',
  ].join(' ');
}

function groundedSchema(
  schema: JsonObject,
  input: TaskResponderInput,
  seed: EvidenceBatch,
): JsonObject {
  if (!seedAvailable(input, seed)) return schema;
  const choices = schema.oneOf;
  if (!Array.isArray(choices)) return schema;
  const suggestions = asQuestionObject(choices[0]) as JsonObject | null;
  const fields = asQuestionObject(suggestions?.properties) as JsonObject | null;
  const questions = asQuestionObject(fields?.questions) as JsonObject | null;
  const items = asQuestionObject(questions?.items) as JsonObject | null;
  if (!suggestions || !fields || !questions || !items) return schema;
  // These are the stock Visit v1 and v2 question schemas. Keep all the stock
  // bounds; v2 preserves both allowed branches for actual partial coverage.
  if (visitNeedsMixed(input)) return suggestions;
  const confirmed = (
    Array.isArray(items.oneOf) ? asQuestionObject(items.oneOf[0]) : items
  ) as JsonObject | null;
  const questionFields = asQuestionObject(
    confirmed?.properties,
  ) as JsonObject | null;
  if (!confirmed || !questionFields?.kind) return schema;
  return {
    ...suggestions,
    properties: {
      ...fields,
      questions: {
        ...questions,
        items: {
          ...confirmed,
          properties: { ...questionFields, kind: { const: 'confirmed_fact' } },
        },
      },
    },
  };
}

/** Only the explicitly seeded Direct Overview call gets this generation guidance.
 * Keep the exact stock runtime parser, validator, citations, and correction budget. */
export function withOverviewRecordGuidance(
  task: VisitTask,
  seed: EvidenceBatch,
): VisitTask {
  const decorate = (
    input: TaskResponderInput,
    messages: ReturnType<VisitTask['createMessages']>,
  ) => {
    const instruction = groundedInstructions(input, seed);
    return instruction
      ? [...messages, { role: 'user' as const, content: instruction }]
      : messages;
  };
  return {
    ...task,
    correctionInstructionForInvalidResult(reason) {
      if (reason === UNSUPPORTED_QUESTION_FACTS_REASON)
        return 'Rewrite the entire response with no dates, measurements, counts, numeric values, or units in questionText or rationale. Name the actual cited observation in words and ask a useful clinician question without asserting a trend, severity or cause. Keep the same available aliases, exact envelope citation union, Korean question form, and all coverage and safety constraints. Do not invent a replacement fact.';
      if (reason !== 'A question text is invalid.')
        return task.correctionInstructionForInvalidResult?.(reason);
      return (
        koreanQuestionForm +
        ' Rewrite the entire response, preserving only exact current evidence IDs, the source-backed clinical purpose, the applicable coverage requirements and all safety rules. Do not translate unsupported claims or invent facts.'
      );
    },
    createResultSchema(input, jsonPrompt) {
      return groundedSchema(
        task.createResultSchema?.(input, jsonPrompt) ?? task.resultSchema,
        input,
        seed,
      );
    },
    createMessages(input) {
      return decorate(input, task.createMessages(input));
    },
    ...(task.scopedFinalizationMessages && {
      scopedFinalizationMessages(input: TaskResponderInput) {
        const messages = task.scopedFinalizationMessages?.(input);
        return messages && decorate(input, messages);
      },
    }),
  };
}
