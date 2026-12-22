import {
  runMultiAgentWorkflow,
  type TaskResponderContract,
  type MultiAgentWorkflowOptions,
  type EvidenceReference,
} from '@orot/agent-runtime';
import { guardConversationHistoryProvider } from './conversationHistoryProviderGuard';
import { executionOptions } from './featureServiceExecution';
import { operationRunId } from './featureRunIdentity';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { HealthPatternPlan } from '../../healthEvidence/healthContext/healthPatternCatalog';
import type { ComputedHealthPattern } from '../../healthEvidence/healthContext/healthPatternComparison';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import {
  healthPatternTimeRange,
  type HealthPatternToolSource,
} from './healthPatternSharedTools';

export type PatternPresentation =
  | 'observed-average'
  | 'group-comparison'
  | 'difference-first'
  | 'no-meaningful-difference';

/** Model selects an app-authored explanation. Displayed measurements, dates
 * and precision are always assembled locally from the exact computed result. */
export function healthPatternAnswerTask(
  plan: HealthPatternPlan,
  result: ComputedHealthPattern,
): TaskResponderContract<PatternPresentation> {
  const choices: readonly PatternPresentation[] =
    result.status === 'observed'
      ? ['observed-average']
      : result.status === 'difference'
        ? ['group-comparison', 'difference-first']
        : ['no-meaningful-difference'];
  const facts = Object.freeze(
    result.status === 'observed'
      ? {
          outcome: plan.outcome,
          grouping: plan.group,
          observedMean: result.observed.mean,
        }
      : {
          exposure: plan.exposure,
          outcome: plan.outcome,
          grouping: plan.group,
          alignment: plan.alignment,
          lowerMean: result.lower.mean,
          upperMean: result.upper.mean,
          difference: result.outcomeDifference,
          threshold: result.worthwhileDifference,
        },
  );
  return {
    taskType: 'health_pattern_answer',
    taskVersion: '2',
    systemPrompt:
      'Select one allowed descriptive presentation based on the app-computed observations. Offered tools read only the selected period. Return only the presentation identifier and cite every supplied or read evidence identifier. No additional facts, diagnosis, causation, advice, numbers, or free text.',
    resultSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { presentation: { type: 'string', enum: choices } },
      required: ['presentation'],
    },
    requireAllEvidenceCitations: true,
    constrainCitationIds: true,
    createMessages() {
      return [{ role: 'user', content: JSON.stringify({ facts, choices }) }];
    },
    validateResult(value) {
      const key =
        value && typeof value === 'object' && !Array.isArray(value)
          ? (value as { presentation?: unknown }).presentation
          : undefined;
      const choice = choices.find(candidate => candidate === key);
      return choice && value && Object.keys(value).length === 1
        ? { status: 'valid', value: choice }
        : {
            status: 'invalid',
            reason: 'Invalid pattern presentation selection.',
          };
    },
  };
}

/** Bind exact source evidence through the shared app execution and task graph.
 * The model gets the shared tool list; every read is bound to the question's
 * period, and the displayed numbers stay the app-computed comparison. */
export async function runHealthPatternPresentation(input: {
  selected: Parameters<typeof executionOptions>[0]['selected'];
  consent: MultiAgentWorkflowOptions['consent'];
  plan: HealthPatternPlan;
  result: ComputedHealthPattern;
  registry: LocalEvidenceReferenceRegistry;
  references: readonly EvidenceReference[];
  window: HealthContextWindow;
  tools: HealthPatternToolSource;
  signal: AbortSignal;
  actionCurrent(): boolean;
  selectedCurrent(): Promise<boolean>;
}) {
  const {
    selected,
    consent,
    plan,
    result,
    registry,
    references,
    window,
    tools,
    signal: operationSignal,
    actionCurrent,
    selectedCurrent,
  } = input;
  const timeRange = healthPatternTimeRange(window);
  // The task only chooses a layout for the already computed comparison.
  // Supply one scoped receipt, validated against every local member. The
  // displayed and saved result still owns all individual original citations.
  const aliases = new LocalEvidenceReferenceRegistry();
  const evidence = aliases.add({
    reference: {
      sourceKind: 'personal_record',
      sourceId: 'selected-pattern-comparison',
      sourceRevision: '1',
      evidenceId: 'selected-pattern-comparison',
      evidenceRevision: '1',
      locator: { kind: 'selected_pattern_comparison_receipt', version: 1 },
      // The receipt describes the selected period and stays inside its bound.
      effectiveTime: timeRange.fromInclusive,
      reviewState: 'unknown',
    },
    content: 'App-computed result verified against all selected observations.',
    validate: async signal =>
      references.length > 0 && registry.revalidateEvidence(references, signal),
    readSource: async () => ({ status: 'unavailable' }),
  });
  // Tool results join the same run registry, so validation traces every
  // read to its source before a result is accepted.
  const shared = await tools({ selected, registry: aliases });
  const base = executionOptions({
    selected,
    operationRunId: operationRunId(),
    consent,
    registry: aliases,
    tools: shared.tools,
    declaredResultTools: shared.declaredResultTools,
    consentPurpose: 'symptom_summary',
    timeRange,
  });
  return runMultiAgentWorkflow(
    {
      ...base,
      provider: guardConversationHistoryProvider(
        base.provider,
        async () =>
          actionCurrent() && (await selectedCurrent()) && actionCurrent(),
      ),
      request: 'Present the selected app-computed result.',
      task: healthPatternAnswerTask(plan, result),
      initialEvidence: {
        items: [evidence],
        conflicts: [],
        coverage: [
          {
            sourceKind: 'personal_record',
            searchedSourceIds: [evidence.sourceId],
            returnedCount: 1,
            resultLimit: 1,
            gaps: [],
            truncated: false,
            requestedTimeRange: timeRange,
          },
        ],
      },
      revalidateEvidence: async (citations, signal) =>
        actionCurrent() &&
        (await selectedCurrent()) &&
        (await base.revalidateEvidence(citations, signal)) &&
        actionCurrent(),
    },
    { signal: operationSignal },
  );
}
