import type {
  MultiAgentBudget,
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import { isObject } from './taskHistory';
import { requestsRoutedPossibilityReport } from './structuredPossibilityReport';

export const routedPossibilityAnalysisVersion = '79';
export const routedPortableResearchVersion = '80';
type RoutedPossibilityTaskVersion =
  | typeof routedPossibilityAnalysisVersion
  | typeof routedPortableResearchVersion;

/** Cold reconstruction keeps the recorded planner profile; this is not provider selection. */
export function routedPossibilityTaskVersion(
  version: string,
): RoutedPossibilityTaskVersion | undefined {
  return version === routedPossibilityAnalysisVersion ||
    version === routedPortableResearchVersion
    ? version
    : undefined;
}
const supportedClinicalVersions = new Set(['77', '78']);
export function routedPossibilityAnalysisBaseVersion(identity: {
  readonly taskVersion: string;
  readonly analysisClinicalVersion?: unknown;
}) {
  const value = identity.analysisClinicalVersion;
  return routedPossibilityTaskVersion(identity.taskVersion) &&
    typeof value === 'string' &&
    supportedClinicalVersions.has(value)
    ? value
    : undefined;
}

const compactRoutedPossibilityPrompt =
  'Korean. Cite exact support or contradictions. Distinguish observed/reported/possible. No diagnosis, odds or medication changes. History is context; retained AI uses prior_output. Ask rather than infer. Follow data tools; keep periods, units and event status. Unknown is not zero. No required document, photo or recording. Public queries never include private facts. Cite public findings separately; exact abstract spans, citations and localClaims, else qualitative. No inferred paper metadata or content. Optional web failure permits local answers; no repeats.';

/** Fresh analysis rendering only. These replace prose, not schemas, tool identity or dispatch. */
const compactRoutedPossibilityToolDescriptions = Object.freeze({
  'local-health-context':
    'Read all imported health history by default. For a narrower period use positive local calendar days or explicit [fromInclusive,toExclusive) ISO instants with IANA zone; use requested calendar boundaries. Choose topics and summary, weekly or daily detail. Keep step sensors separate. Heart rate overlapping imported workouts marks timing only, not exercise, rest or cause. No HealthKit reads. For medication doseHistory use exact medicationName, page >=0 and pageSize 1–20; follow hasMore. Registration/schedule are not intake; absent events are unknown.',
  'local-medical-documents':
    'Read imported PDF/checkup, scan or photo excerpts for Disease Possibility once alongside health records, or on document requests. A broad query works: best excerpt per source first, up to 8, ranked by query then confirmed exam date. Use medical_document title, date and exact excerpt values/units; no estimates or diagnosis. Unknown exam date: name the title, say unconfirmed, separate from periods/trends/figures. Printed dates, import and capture time are not confirmed exam dates. Report coverage gaps that matter.',
} as const);

/** Apply only after the existing clinical relevance binder has attached the owner resolver. */
export function withRoutedPossibilityAnalysisTask<T>(
  task: TaskResponderContract<T>,
  input: Pick<TaskResponderInput, 'context'>,
  budget: MultiAgentBudget,
  version: RoutedPossibilityTaskVersion = routedPossibilityAnalysisVersion,
) {
  if (
    !supportedClinicalVersions.has(task.taskVersion) ||
    budget.contextProfile !== 'analysis_8k' ||
    !requestsRoutedPossibilityReport(input)
  )
    return task;
  return {
    ...task,
    taskVersion: version,
    ...(version === routedPortableResearchVersion
      ? { portableResearchPlanner: true as const }
      : {}),
    analysisClinicalVersion: task.taskVersion,
    systemPrompt: compactRoutedPossibilityPrompt,
    nativeToolDescriptions: compactRoutedPossibilityToolDescriptions,
    createMessages(request: TaskResponderInput) {
      return task.createMessages(request).map(message => {
        if (
          message.role !== 'user' ||
          typeof message.content !== 'string' ||
          !message.content.startsWith('{')
        )
          return message;
        const payload: unknown = JSON.parse(message.content);
        if (
          !isObject(payload) ||
          !payload.answerTemplate ||
          !payload.reportRelevance
        )
          return message;
        // Copy first; stripping these fields preserves the remaining JSON key order.
        const retained = { ...payload };
        delete retained.answerRequirements;
        delete retained.temporalRequirements;
        delete retained.reportRelevance;
        for (const key of [
          'previousConversation',
          'priorDialogue',
          'evidence',
          'coverage',
          'conflicts',
        ]) {
          const entries = retained[key];
          if (Array.isArray(entries) && !entries.length) delete retained[key];
        }
        if (retained.priorDialogueOmitted === false)
          delete retained.priorDialogueOmitted;
        return {
          ...message,
          content: JSON.stringify({
            ...retained,
            reportRelevance:
              'Symptoms, trends, clinical findings and actual intake only; no schedules, registrations or archives. Use actual dose time. Without observations ask onset.',
            answerTemplate:
              'Report: observations, explanations, evidence, unknowns, nextSteps without headings. Clarification/refusal/prior output: string.',
          }),
        };
      });
    },
  };
}
