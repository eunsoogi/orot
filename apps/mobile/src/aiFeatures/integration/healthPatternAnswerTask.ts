import {
  bindNativeReportContext,
  runMultiAgentWorkflow,
  type TaskResponderContract,
  type TaskResponderInput,
  type MultiAgentWorkflowOptions,
  type EvidenceReference,
  type WorkflowResultPublication,
} from '@orot/agent-runtime';
import { guardConversationHistoryProvider } from './conversationHistoryProviderGuard';
import { executionOptions } from './featureServiceExecution';
import { operationRunId } from './featureRunIdentity';
import { selectedAppleReportContext } from './selectedAppleReportContext';
import { reportOutputLengthProvider } from '../../providers/reportOutputLengthProvider';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { HealthPatternPlan } from '../../healthEvidence/healthContext/healthPatternCatalog';
import type { ComputedHealthPattern } from '../../healthEvidence/healthContext/healthPatternComparison';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import {
  healthPatternLocalDays,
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
  const presentationOf = (value: unknown) => {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).length !== 1
    )
      return undefined;
    const key = (value as { presentation?: unknown }).presentation;
    return choices.find(candidate => candidate === key);
  };
  const checkedIds = (input: TaskResponderInput) =>
    input.evidence.items.map(item => item.evidenceId);
  return {
    taskType: 'health_pattern_answer',
    taskVersion: '3',
    systemPrompt:
      'Select one allowed descriptive presentation based on the app-computed observations. Offered tools read only the selected period. Return only the presentation identifier. The app attaches checked sources. No additional facts, diagnosis, causation, advice, numbers, or free text.',
    resultSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { presentation: { type: 'string', enum: choices } },
      required: ['presentation'],
    },
    providerDefaultReportOutput: true,
    // The displayed comparison is complete before the model starts. A read that
    // returned only a part, such as a ranked search, cannot make it incomplete.
    allowPartialEvidence: true,
    nativeEvidenceProgress: 'until_unchanged',
    // The app already owns the exact comparison and its original source rows.
    // Its shared graph binds only this run's checked comparison and tool receipts.
    embeddedResultCitationIds(value, input) {
      return input && presentationOf(value) ? checkedIds(input) : undefined;
    },
    citationsCoverResult(_value, citations, input) {
      if (!input) return false;
      const expected = checkedIds(input);
      const ids = new Set(expected);
      return (
        ids.size > 0 &&
        ids.size === expected.length &&
        citations.length === ids.size &&
        citations.every(citation => ids.has(citation.evidenceId))
      );
    },
    createMessages() {
      return [{ role: 'user', content: JSON.stringify({ facts, choices }) }];
    },
    validateResult(value) {
      const choice = presentationOf(value);
      return choice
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
  publish?: WorkflowResultPublication<PatternPresentation>['publishValidatedResult'];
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
    localDays: healthPatternLocalDays(window),
  });
  const native = actionCurrent()
    ? selectedAppleReportContext(selected)
    : undefined;
  if (native) bindNativeReportContext(base.execution, native);
  return runMultiAgentWorkflow(
    {
      ...base,
      provider: guardConversationHistoryProvider(
        reportOutputLengthProvider(base.provider, selected.remoteProcessing),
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
    { publishValidatedResult: input.publish },
  );
}
