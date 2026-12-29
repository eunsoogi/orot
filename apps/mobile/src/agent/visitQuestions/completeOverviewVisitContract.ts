import type { EvidenceBatch, EvidenceCoverage } from '@orot/agent-runtime';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { asQuestionObject, hasOnlyQuestionKeys } from './questionShape';
import { QUESTION_DECISION_RELEVANCE_REASON } from './questionDecisionRelevance';
import type {
  VisitQuestionTaskValidation,
  VisitQuestionTaskResult,
} from './taskContract';

/** Wire sentinel for a positive, current read that provides no useful agenda.
 * It isn't user-facing copy, a missing-record result, or a provider refusal. */
export const NO_SUPPORTED_OVERVIEW_VISIT_TOPIC =
  'no_supported_overview_visit_topic';

export function isNoSupportedOverviewVisitTopic(value: JsonValue) {
  const item = asQuestionObject(value);
  return (
    !!item &&
    hasOnlyQuestionKeys(item, ['status', 'message']) &&
    item.status === 'needs_clarification' &&
    item.message === NO_SUPPORTED_OVERVIEW_VISIT_TOPIC
  );
}

/** Says only that a list of earlier AI results has another page. What was read
 * is whole, and a result that could not be included is reported as a gap. The
 * rows of earlier pages stay in the evidence after the last page was read. */
export const hasOnlyMorePages = (row: EvidenceCoverage) =>
  row.sourceKind === 'generated_artifact' &&
  row.selectionMethod === 'paged_retrieval' &&
  !row.unavailable &&
  !row.gaps.length;

/** Accepts the fixed no-topic answer from every model, only after a complete
 * read that returned personal records. A gap or conflict never supports it. */
export function noTopicAfterCompleteRead(
  value: JsonValue,
  { evidence }: { readonly evidence: EvidenceBatch },
  citations?: readonly unknown[],
): VisitQuestionTaskValidation<VisitQuestionTaskResult> | undefined {
  if (
    !isNoSupportedOverviewVisitTopic(value) ||
    citations?.length ||
    evidence.conflicts.length ||
    !evidence.items.some(item => item.sourceKind === 'personal_record') ||
    !evidence.coverage.length ||
    evidence.coverage.some(
      row =>
        row.gaps.length > 0 ||
        row.unavailable ||
        (row.truncated &&
          row.selectionMethod !== 'ranked_retrieval' &&
          !hasOnlyMorePages(row)),
    )
  )
    return undefined;
  return {
    status: 'valid',
    value: {
      status: 'needs_clarification',
      message: NO_SUPPORTED_OVERVIEW_VISIT_TOPIC,
    },
  };
}

const completeAgendaRelevanceReason =
  'The completed Overview read did not support a useful cited agenda.';
export function classifyOverviewVisitRelevance(
  validation: VisitQuestionTaskValidation<VisitQuestionTaskResult>,
  complete: boolean,
): VisitQuestionTaskValidation<VisitQuestionTaskResult> {
  return complete &&
    validation.status === 'invalid' &&
    validation.reason === QUESTION_DECISION_RELEVANCE_REASON
    ? { status: 'invalid', reason: completeAgendaRelevanceReason }
    : validation;
}

/** The dispatcher still issues only its original correction after validation.
 * Do not ask for an authored user goal from the completed Home-button read. */
export function completeOverviewVisitRelevanceCorrection(reason: string) {
  if (reason !== completeAgendaRelevanceReason) return;
  return (
    'Keep only useful questions for the scheduled appointment, supported by exact admitted evidence IDs. Treat a routine observation as a topic, not an abnormality or advice. Do not reopen record verification without a documented concern, invent a test or pad the list. If no useful topic remains, return needs_clarification, message=' +
    NO_SUPPORTED_OVERVIEW_VISIT_TOPIC +
    ' and citations=[]. Do not ask the user for a goal. Preserve all clinical safety and citation validation.'
  );
}

/** Current local evidence permits a useful bounded agenda even if other
 * coverage is incomplete. Keep relevant reads offered for a specific gap. */
export function completeOverviewVisitPrompt(prompt: string, complete: boolean) {
  const targeted = prompt.replace(
    'Read relevant medicines, measurements, activity, sleep and symptoms together for broad prep; detail=weekly for comparisons.',
    'Focus on the current record-backed visit topic; use a targeted read only for a specific missing fact needed for a useful question.',
  );
  if (!complete) return targeted;
  return targeted
    .replace(
      'If unsupported, return needs_clarification; ask one focused visit-goal question if useful.',
      'If no useful cited visit topic is supported, use the no-topic result permitted by the schema, not a question to the user.',
    )
    .replace(
      'If no useful question is supported, return needs_clarification instead of filling a list.',
      'If no useful question is supported, use the no-topic result permitted by the schema instead of filling a list.',
    )
    .replace(
      'Ask one focused question about the visit goal or concern only when it would materially help.',
      'Do not ask the user about the visit goal from this button.',
    );
}

type Window = EvidenceCoverage['requestedTimeRange'];
const sameWindow = (left: Window, right: Window) =>
  left?.fromInclusive === right?.fromInclusive &&
  left?.toExclusive === right?.toExclusive;

const completeCoverage = (row: EvidenceCoverage) =>
  !row.unavailable &&
  !row.gaps.length &&
  ((!row.truncated && row.nextCursor === undefined) || hasOnlyMorePages(row)) &&
  sameWindow(row.requestedTimeRange, row.coveredTimeRange);

/** The app-owned prefetch already validated the bounded period and owner. Its
 * stock typed period tool expresses completeness with positive matched source
 * IDs, without duplicate window fields. An explicit pair is not that proof. Reprove
 * that exact witness in the current batch instead of interpreting no gaps in a
 * missing, ranked or unrelated receipt as complete scope. */
export function hasCompleteOverviewVisitCoverage(
  seed: EvidenceBatch,
  current: EvidenceBatch,
) {
  if (
    !seed.items.length ||
    !seed.coverage.length ||
    !current.coverage.length ||
    !seed.coverage.every(completeCoverage) ||
    !current.coverage.every(completeCoverage)
  )
    return false;
  const seeds = new Set(seed.items.map(item => item.sourceId));
  const matches = (row: EvidenceCoverage) => {
    const searched = new Set(row.searchedSourceIds);
    return (
      row.sourceKind === 'personal_record' &&
      row.selectionMethod === undefined &&
      row.requestedTimeRange === undefined &&
      row.coveredTimeRange === undefined &&
      row.returnedCount === seed.items.length &&
      searched.size === seeds.size &&
      row.searchedSourceIds.every(id => seeds.has(id))
    );
  };
  return seed.coverage.some(
    proof =>
      matches(proof) &&
      current.coverage.some(
        row => matches(row) && row.resultLimit === proof.resultLimit,
      ),
  );
}

/** Keep existing clinical question fields, valid clarification suggestions, and
 * needs_clarification choices so every adapter routes recovery identically. */
export function groundedOverviewVisitSchema(
  schema: JsonObject,
  _mixed: boolean,
  questionText: string,
  rationale: string,
): JsonObject {
  const choices = schema.oneOf;
  if (!Array.isArray(choices)) return schema;
  const suggestions = asQuestionObject(choices[0]) as JsonObject | null;
  const fields = asQuestionObject(suggestions?.properties) as JsonObject | null;
  const questions = asQuestionObject(fields?.questions) as JsonObject | null;
  const items = asQuestionObject(questions?.items) as JsonObject | null;
  if (!suggestions || !fields || !questions || !items) return schema;
  const confirmed = (
    Array.isArray(items.oneOf) ? asQuestionObject(items.oneOf[0]) : items
  ) as JsonObject | null;
  const questionFields = asQuestionObject(
    confirmed?.properties,
  ) as JsonObject | null;
  if (!confirmed || !questionFields?.kind) return schema;
  const described = {
    ...confirmed,
    properties: {
      ...questionFields,
      questionText: {
        ...(asQuestionObject(questionFields.questionText) as JsonObject),
        description: questionText,
      },
      rationale: {
        ...(asQuestionObject(questionFields.rationale) as JsonObject),
        description: rationale,
      },
    },
  };
  const grounded = {
    ...suggestions,
    properties: {
      ...fields,
      questions: {
        ...questions,
        items: Array.isArray(items.oneOf)
          ? { ...items, oneOf: [described, ...items.oneOf.slice(1)] }
          : described,
      },
    },
  };
  return { ...schema, oneOf: [grounded, ...choices.slice(1)] };
}
