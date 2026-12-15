import {
  analysisWorkflowBudget,
  EVIDENCE_WORKFLOW_BUDGET,
} from '../evidenceWorkflowBudget';
import { compactVisitEvidence } from './compactVisitEvidenceProjection';
import type {
  MultiAgentBudget,
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { VisitQuestionTaskResult } from './taskContract';
import { boundedVisitQuestionTask } from './boundedVisitQuestionTask';
import { visitClarificationIds } from './clarificationSelection';

const writingPolicy = [
  'Ask 1–5 concise, distinct Korean questions on meaningful symptoms, evaluation, management options, monitoring or follow-up. No filler, recording audits, medicine lists or unrelated tests. If unsupported, ask one focused visit-goal clarification; no claims about missing records or unnecessary care.',
  'Use only cited observations. Never diagnose, prescribe, change doses, infer normality or invent trends/thresholds. Preserve exact dates and numbers with complete units, no rounding/calculation. Omit unsupported comparisons; provenance stays in citations. Mention actual material conflicts or documented errors, not routine variation, inferred device differences or generic missing-data caveats. Unknown is not zero.',
  'Prior AI is historical, not fact. Ranked reads do not prove absence or completion. Keep narrow periods. Medication registration, prescription and actual administered events differ; schedule absence is not nonuse. Infer no missed or future doses. Workout overlap is not exercise, rest or cause; lone heart-rate peaks are not persistent. Respect sleep sensors and computed durations; no coding values. Ask about explicit reliability concerns.',
].join(' ');

const closedWritingPolicy =
  'Ask 1–5 distinct Korean visit questions: symptoms, evaluation, care options, monitoring, follow-up. No filler, record audits, drug lists, unrelated tests. Unsupported: one visit-goal clarification, no missing-record or unnecessary-care claims. Cite exact dates/values/full units; no calculations, rounding, unsupported comparisons, trends or thresholds. No diagnoses, prescriptions, dose changes or assumed normality. Mention material conflicts/documented errors, not routine variation, guessed devices or generic caveats. Unknown ≠ zero. Prior AI is history, not fact; ranked reads prove neither absence nor completion. Use narrow periods. Distinguish registration, prescription, administration; infer no nonuse or missed/future doses. Workout overlap proves timing only, not exercise, rest or cause; peaks ≠ persistence. Respect sleep sensors/durations; no codes. Ask about explicit reliability concerns.';
const legacyResult =
  'JSON only: {type:"result",value,citations}. Value: {status:"suggestions",questions} (1–5) or {status:"needs_clarification",message}. Confirmed_fact: kind="confirmed_fact",questionText,rationale,priority,evidenceIds (1–3 IDs from rows). Clarification: kind="clarification",priority,offered clarificationId. Priority: routine|important. Citations = unique used IDs. No extras or IDs in prose.';
function visitMessages(
  input: TaskResponderInput,
  decision: boolean,
  isCanonicalHealth: (
    item: TaskResponderInput['evidence']['items'][number],
  ) => boolean,
) {
  const items = input.evidence.items.map(item => [
    item.evidenceId,
    item.sourceKind,
    item.effectiveTime,
    item.reviewState,
    item.content,
  ]);
  const compact = compactVisitEvidence(
    items,
    input.research?.canRequestEvidence === false,
    index => isCanonicalHealth(input.evidence.items[index]!),
  );
  const outputOnly = input.research?.canRequestEvidence === false;
  const keys = [
    ...new Set(input.evidence.coverage.flatMap(record => Object.keys(record))),
  ].filter(
    key => !outputOnly || !['searchedSourceIds', 'resultLimit'].includes(key),
  );
  return [
    {
      role: 'user' as const,
      content: [
        input.request,
        input.context == null ? '' : 'Visit ' + JSON.stringify(input.context),
        items.length ? 'Evidence [id,kind,time,review,text] ' + compact : '',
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
          : 'Clarification IDs ' + JSON.stringify(visitClarificationIds(input)),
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
    'Find relevant local records. For imported reports query topic, test or title; cite title and confirmed exam date, otherwise say unknown. Never substitute import time, estimate values or diagnose. Copy units; report material coverage.',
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
  if (window > 4096) return bounded;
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

/** Persisted and uncapped legacy tasks retain v1; every advertised cap uses validated admission. */
export function visitTaskBudget(
  option: Parameters<typeof analysisWorkflowBudget>[0],
  providerWindow: number | undefined,
) {
  return option.contextWindowTokens !== undefined ||
    providerWindow !== undefined
    ? analysisWorkflowBudget(option)
    : EVIDENCE_WORKFLOW_BUDGET;
}
