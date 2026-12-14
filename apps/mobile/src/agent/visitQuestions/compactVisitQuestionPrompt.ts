import type {
  MultiAgentBudget,
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { VisitQuestionTaskResult } from './taskContract';
import { visitClarificationIds } from './clarificationSelection';

const writingPolicy = [
  'Ask 1–5 concise, distinct Korean questions on meaningful symptoms, evaluation, management options, monitoring or follow-up. No filler, recording audits, medicine lists or unrelated tests. If unsupported, ask one focused visit-goal clarification; no claims about missing records or unnecessary care.',
  'Use only cited observations. Never diagnose, prescribe, change doses, infer normality or invent trends/thresholds. Preserve exact dates and numbers with complete units, no rounding/calculation. Omit unsupported comparisons; provenance stays in citations. Mention actual material conflicts or documented errors, not routine variation, inferred device differences or generic missing-data caveats. Unknown is not zero.',
  'Prior AI is historical, not fact. Ranked reads do not prove absence or completion. Keep narrow periods. Medication registration, prescription and actual administered events differ; schedule absence is not nonuse. Infer no missed or future doses. Workout overlap is not exercise, rest or cause; lone heart-rate peaks are not persistent. Respect sleep sensors and computed durations; no coding values. Ask about explicit reliability concerns.',
].join(' ');

const legacyResult =
  'Only JSON: type=result, value, citations. Value: status=suggestions and 1–5 questions, or status=needs_clarification and message. For confirmed_fact include kind, questionText, rationale, priority, and 1–3 exact evidenceIds. For clarification include only kind, priority and an offered clarificationId. Priority is routine or important. Citations are the unique used ID union. No extra fields or IDs in prose.';
function visitMessages(input: TaskResponderInput, decision: boolean) {
  const items = input.evidence.items.map(item => [
    item.evidenceId,
    item.sourceKind,
    item.effectiveTime,
    item.reviewState,
    item.content,
  ]);
  const keys = [
    ...new Set(input.evidence.coverage.flatMap(record => Object.keys(record))),
  ];
  return [
    {
      role: 'user' as const,
      content: [
        input.request,
        input.context == null ? '' : 'Visit ' + JSON.stringify(input.context),
        items.length
          ? 'Evidence [id,kind,time,review,text] ' + JSON.stringify(items)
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
): TaskResponderContract<VisitQuestionTaskResult> {
  const window = Math.min(
    budget.contextWindowTokens ?? Infinity,
    providerWindow ?? Infinity,
  );
  if (!Number.isSafeInteger(window) || window <= 0 || window > 4096)
    return task;
  return {
    ...task,
    taskVersion: '3',
    systemPrompt: writingPolicy,
    nativeToolDescriptions: descriptions,
    compactPortableResultInstructions: legacyResult,
    allowInitialPortableFinalization: true,
    createMessages(input) {
      return visitMessages(input, false);
    },
    scopedFinalizationMessages(input) {
      return visitMessages(input, true);
    },
  };
}
