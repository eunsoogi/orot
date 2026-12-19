export { analysisWorkflowBudget as visitTaskBudget } from '../evidenceWorkflowBudget';
import { compactVisitEvidence } from './compactVisitEvidenceProjection';
import { ANALYSIS_CONTEXT_TOKENS } from '@orot/agent-runtime';
import type {
  MultiAgentBudget,
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { VisitQuestionTaskResult } from './taskContract';
import { boundedVisitQuestionTask } from './boundedVisitQuestionTask';
import { withVisitResultCodec } from './visitEmbeddedResultCitations';
import { clarificationQuestionsForContext } from './questionDecisionRelevance';
import { visitClarificationIds } from './clarificationSelection';
import {
  closedWritingPolicy,
  originalVisitPrompts,
  withClosedVisitSelection,
} from './visitWritingPrompts';

const writingPolicy = [
  'Ask 1–5 concise, distinct Korean questions on meaningful symptoms, evaluation, management options, monitoring or follow-up. No filler, recording audits, medicine lists or unrelated tests. If unsupported, ask one focused visit-goal clarification; no claims about missing records or unnecessary care.',
  'Use only cited observations. Never diagnose, prescribe, change doses, infer normality or invent trends/thresholds. Preserve exact dates and numbers with complete units, no rounding/calculation. Omit unsupported comparisons; provenance stays in citations. Mention actual material conflicts or documented errors, not routine variation, inferred device differences or generic missing-data caveats. Unknown is not zero.',
  'Prior AI is historical, not fact. Ranked reads do not prove absence or completion. Keep narrow periods. Medication registration, prescription and actual administered events differ; schedule absence is not nonuse. Infer no missed or future doses. Workout overlap is not exercise, rest or cause; lone heart-rate peaks are not persistent. Respect sleep sensors and computed durations; no coding values. Ask about explicit reliability concerns.',
].join(' ');

const clarificationPairWire =
  'JSON only: {type:"result",value,citations}. Value: {status:"suggestions",questions} (1–5) or {status:"needs_clarification",message}. Each question: kind,questionText,rationale,priority,evidenceIds. Clarification: copy one offered pair, evidenceIds=[]. Confirmed_fact: 1–3 current IDs. Priority: routine|important. Citations = exact unique used IDs only.';
const legacyResult =
  'JSON only: {type:"result",value,citations}. Value: {status:"suggestions",questions} (1–5) or {status:"needs_clarification",message}. Confirmed_fact: kind="confirmed_fact",questionText,rationale,priority,evidenceIds (1–3 IDs from rows). Clarification: kind="clarification",priority,offered clarificationId. Priority: routine|important. Citations = unique used IDs. No extras or IDs in prose.';
function visitMessages(
  input: TaskResponderInput,
  decision: boolean,
  isCanonicalHealth: (
    item: TaskResponderInput['evidence']['items'][number],
  ) => boolean,
  legacy = false,
) {
  const outputOnly = input.research?.canRequestEvidence === false;
  const compact = legacy
    ? ''
    : compactVisitEvidence(
        input.evidence.items.map(item => [
          item.evidenceId,
          item.sourceKind,
          item.effectiveTime,
          item.reviewState,
          item.content,
        ]),
        outputOnly,
        index => isCanonicalHealth(input.evidence.items[index]!),
      );
  const keys = [
    ...new Set(input.evidence.coverage.flatMap(record => Object.keys(record))),
  ].filter(
    key =>
      legacy ||
      !outputOnly ||
      !['searchedSourceIds', 'resultLimit'].includes(key),
  );
  return [
    {
      role: 'user' as const,
      content: [
        input.request,
        legacy
          ? 'Appointment and user context: ' +
            JSON.stringify(input.context ?? null)
          : input.context == null
            ? ''
            : 'Visit ' + JSON.stringify(input.context),
        legacy
          ? 'Available evidence: ' +
            JSON.stringify(
              input.evidence.items.map(
                ({
                  evidenceId,
                  sourceKind,
                  effectiveTime,
                  reviewState,
                  content,
                }) => ({
                  evidenceId,
                  sourceKind,
                  effectiveTime,
                  reviewState,
                  content,
                }),
              ),
            )
          : input.evidence.items.length
            ? 'Evidence [id,kind,time,review,text] ' + compact
            : '',
        input.evidence.conflicts.length
          ? 'Conflicts ' + JSON.stringify(input.evidence.conflicts)
          : '',
        keys.length
          ? 'Coverage by columns ' +
            JSON.stringify(keys) +
            ' ' +
            JSON.stringify(
              input.evidence.coverage.map(row =>
                keys.map(
                  key => (row as unknown as Record<string, unknown>)[key],
                ),
              ),
            )
          : '',
        decision
          ? ''
          : legacy
            ? 'App choices [questionText,rationale]: ' +
              JSON.stringify(
                clarificationQuestionsForContext(input).map(
                  ({ questionText, rationale }) => [questionText, rationale],
                ),
              )
            : 'Clarification IDs ' +
              JSON.stringify(visitClarificationIds(input)),
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];
}
const descriptions = Object.freeze({
  'local-health-context':
    'Read imported health (all without a period). Narrow by local days or an ISO [start,end) in IANA zone. Keep step sensors separate. Workout heart-rate overlap marks timing, not exercise, rest or cause. No new HealthKit read.',
  'visit-question-personal-record-search':
    'Search topic, test or title. Cite report title and confirmed exam date, never import time. Exact units and material coverage. No estimates or diagnoses.',
  'visit-question-reviewed-memory-search':
    'Search linked memory; respect review state. User reports are history, not diagnoses.',
  'local-conversation-artifacts':
    'Search saved AI chats as historical interpretations, not verified facts. Use cursor for older results.',
  'artifact-personal-source':
    'Open the linked original personal record or source excerpt using the saved opaque reference.',
  'artifact-reviewed-memory-source':
    'Open the linked original memory using the opaque reference; preserve review state.',
} as const);

export function withCompactVisitQuestionPrompt(
  task: TaskResponderContract<VisitQuestionTaskResult>,
  budget: MultiAgentBudget,
  providerWindow?: number,
  isCanonicalHealth: (
    item: TaskResponderInput['evidence']['items'][number],
  ) => boolean = () => false,
): TaskResponderContract<VisitQuestionTaskResult> {
  const window = Math.min(
    ANALYSIS_CONTEXT_TOKENS,
    budget.contextWindowTokens ?? Infinity,
    providerWindow ?? Infinity,
  );
  if (
    budget.contextProfile !== 'analysis_8k' ||
    !Number.isSafeInteger(window) ||
    window <= 0
  )
    return task;
  const bounded = boundedVisitQuestionTask(task);
  if (window > 4096) return withClosedVisitSelection(bounded);
  return {
    ...bounded,
    taskVersion: '3',
    systemPrompt: writingPolicy,
    nativeToolDescriptions: descriptions,
    compactPortableResultInstructions: legacyResult,
    allowInitialPortableFinalization: true,
    portableFinalEmbedsCitationIds: true,
    createMessages(input) {
      return visitMessages(input, false, isCanonicalHealth);
    },
    scopedFinalSystemPrompt(input) {
      return input.research?.canRequestEvidence === false
        ? closedWritingPolicy
        : writingPolicy;
    },
    scopedFinalizationMessages(input) {
      return visitMessages(input, true, isCanonicalHealth);
    },
  };
}

/** Pack the original Visit task without changing its clarification or result schema. */
function packOriginalVisitQuestionTask(
  task: TaskResponderContract<VisitQuestionTaskResult>,
  isCanonicalHealth: (
    item: TaskResponderInput['evidence']['items'][number],
  ) => boolean,
  guidedTransport: boolean,
): TaskResponderContract<VisitQuestionTaskResult> {
  return {
    ...task,
    ...originalVisitPrompts,
    nativeToolDescriptions: {
      'visit-question-personal-record-search':
        descriptions['visit-question-personal-record-search'],
      'visit-question-reviewed-memory-search':
        descriptions['visit-question-reviewed-memory-search'],
      'local-conversation-artifacts':
        descriptions['local-conversation-artifacts'],
      'artifact-personal-source': descriptions['artifact-personal-source'],
      'artifact-reviewed-memory-source':
        descriptions['artifact-reviewed-memory-source'],
    },
    // On broad artifact runs the portable encoding avoids duplicating schema
    // metadata beside the full tool catalog. Result validation stays shared.
    ...(!guidedTransport && {
      compactPortableResultInstructions: clarificationPairWire,
    }),
    scopedFinalizationMessages(input) {
      // The over-budget decision turn does not write or need the response-copy choices.
      return visitMessages(input, true, isCanonicalHealth, true);
    },
    createMessages(input) {
      return visitMessages(input, false, isCanonicalHealth, true);
    },
  };
}

/** The default ceiling does not select a new response wire for an existing task. */
export function visitQuestionPromptFor(
  task: Parameters<typeof withCompactVisitQuestionPrompt>[0],
  budget: MultiAgentBudget,
  capabilities: Pick<
    import('@orot/model-runtime').LanguageModelProvider['capabilities'],
    'contextWindowTokens' | 'structuredOutput'
  >,
  isCanonicalHealth: NonNullable<
    Parameters<typeof withCompactVisitQuestionPrompt>[3]
  >,
  wideToolCatalog: boolean,
  resultCodec: 'api' | 'legacy' | 'local' = 'legacy',
) {
  const { contextWindowTokens: providerWindow, structuredOutput } =
    capabilities;
  const selected =
    budget.contextWindowTokens === undefined && providerWindow === undefined
      ? packOriginalVisitQuestionTask(
          task,
          isCanonicalHealth,
          structuredOutput && !wideToolCatalog,
        )
      : withCompactVisitQuestionPrompt(
          task,
          budget,
          providerWindow,
          isCanonicalHealth,
        );
  return withVisitResultCodec(selected, resultCodec);
}
