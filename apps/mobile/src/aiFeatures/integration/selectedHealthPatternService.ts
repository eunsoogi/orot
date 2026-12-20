import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import { MAX_SELECTED_HEALTH_PATTERN_REFERENCES } from '../../healthEvidence/healthContext/healthPatternEligibility';
import {
  compareHealthPattern,
  healthPatternDisplayFacts,
} from '../../healthEvidence/healthContext/healthPatternComparison';
import { validateHealthContextWindow } from '../../healthEvidence/healthContext/window';
import { createHealthPatternResultReceipts } from './healthPatternResultReceipts';
import { createLinkedAbortController } from './linkedAbortController';
import { runHealthPatternPresentation } from './healthPatternAnswerTask';
import type { HealthPatternToolSource } from './healthPatternSharedTools';
export type {
  HealthPatternQuestionOwner,
  SelectedHealthPatternOutcome,
} from './selectedHealthPatternTypes';
import {
  referenceOnly,
  selectionIdentity,
  type PatternAiSelector,
  type Selection,
  type Question,
  type PatternResult,
  type HealthPatternQuestionOwner,
  type SelectedHealthPatternOutcome,
} from './selectedHealthPatternTypes';
import { stableJson } from './evidenceUtils';
import { apiOptionOwner } from '../../providers/apiKey/apiKeySelectionOptions';
import { AiProviderSelectionError } from './provider';

const safeFailure = { status: 'failed' } as const;
const cancelled = { status: 'cancelled' } as const;
const noComparison = { status: 'non-comparable' } as const;
/** Uses the existing analysis graph; the explicit selection is the only path
 * to request the named series. Preparation never selects a provider or reads rows. */
export function createSelectedHealthPatternService({
  selectedAi,
  consent,
  tools,
  requireOnDeviceSelectionWitness = false,
}: {
  selectedAi: PatternAiSelector;
  consent: MultiAgentWorkflowOptions['consent'];
  /** The shared tool list of the answer step, bound to the question period. */
  tools: HealthPatternToolSource;
  requireOnDeviceSelectionWitness?: boolean;
}) {
  const prepared = new WeakMap<
    Question,
    HealthPatternQuestionOwner & { stamp: string }
  >();
  const consumed = new WeakSet<Question>();
  const receipts = createHealthPatternResultReceipts();
  let active: AbortController | undefined;
  return {
    openSource: receipts.openSource,
    retain: receipts.retain,
    prepare(owner: HealthPatternQuestionOwner): boolean {
      if (
        !owner.isCurrent() ||
        prepared.has(owner.question) ||
        consumed.has(owner.question)
      )
        return false;
      try {
        const { from, to } = validateHealthContextWindow(owner.window);
        if (
          to - from > 57 * 86_400_000 ||
          owner.window.doseHistory ||
          owner.window.typedHeartRateCategory
        )
          return false;
      } catch {
        return false;
      }
      prepared.set(
        owner.question,
        Object.freeze({
          ...owner,
          stamp: stableJson(owner.question),
          window: Object.freeze({ ...owner.window }),
        }),
      );
      return true;
    },
    async launch(
      question: Question,
      input: Selection,
    ): Promise<SelectedHealthPatternOutcome> {
      const owner = prepared.get(question);
      const current = () =>
        !input.signal.aborted &&
        input.isCurrent() &&
        prepared.get(question) === owner &&
        owner?.isCurrent() === true;
      if (!owner || !current() || owner.stamp !== stableJson(question))
        return cancelled;
      consumed.add(question);
      prepared.delete(question);
      active?.abort();
      const linked = createLinkedAbortController(input.signal);
      const { signal: launchSignal } = (active = linked.controller);
      let retired = false;
      let selectionCurrent = () => true;
      let unsubscribeSelection: (() => void) | undefined;
      const ownsAction = () =>
        !retired &&
        !launchSignal.aborted &&
        input.isCurrent() &&
        owner.isCurrent() &&
        owner.stamp === stableJson(question);
      const actionCurrent = () => {
        retired ||= !ownsAction() || !selectionCurrent();
        return !retired;
      };
      try {
        const selected = await selectedAi(launchSignal, ownsAction);
        const witness = selected.onDeviceSelectionWitness;
        const account = apiOptionOwner(selected.option);
        // The canonical resolver captures this before the async saved-choice
        // lookup. Do not mint a fresh proof for a selection that no longer owns it.
        if (
          requireOnDeviceSelectionWitness &&
          !selected.remoteProcessing &&
          witness?.isCurrent() !== true
        )
          return { status: 'model-unavailable' };
        const ownership = witness ?? account;
        if (ownership) {
          selectionCurrent = () => ownership.isCurrent();
          if (!actionCurrent()) return cancelled;
          unsubscribeSelection = ownership.subscribe(() => {
            if (!selectionCurrent()) linked.controller.abort();
          });
        }
        if (!actionCurrent()) return cancelled;
        const identity = selectionIdentity(selected);
        const selectedCurrent = async () =>
          actionCurrent() &&
          selectionIdentity(
            await selectedAi(launchSignal, actionCurrent, 'report-membership'),
          ) === identity &&
          actionCurrent();
        const scope = Object.freeze({ window: owner.window });
        const details = await owner.readSelectedSeries(question.plan, scope, {
          signal: launchSignal,
          isCurrent: actionCurrent,
        });
        if (!actionCurrent()) return cancelled;
        if (details.status !== 'ready') return details;
        const {
          registry,
          exposure,
          outcome,
          reproveScope,
          reproveSourceOwner,
        } = details;
        if (exposure.scope !== scope || outcome.scope !== scope)
          return noComparison;
        const result = compareHealthPattern(question.plan, exposure, outcome);
        if (!('planId' in result)) return noComparison;
        const pairs =
          result.status === 'observed'
            ? result.observed.pairs
            : [...result.lower.pairs, ...result.upper.pairs];
        const all = pairs.flatMap(row =>
          [...row.exposureReferences, ...row.outcomeReferences].map(
            referenceOnly,
          ),
        );
        const references = [
          ...new Map(
            all.map(reference => [stableJson(reference), reference]),
          ).values(),
        ];
        if (
          !references.length ||
          (result.status === 'observed' && references.length < pairs.length) ||
          references.length > MAX_SELECTED_HEALTH_PATTERN_REFERENCES ||
          !references.every(ref => registry.resolve(ref))
        )
          return noComparison;
        const reprove = async (signal: AbortSignal) =>
          !signal.aborted &&
          (await selectedCurrent()) &&
          (await reproveScope(signal)) &&
          (await registry.revalidateEvidence(references, signal)) &&
          actionCurrent();
        if (!(await reprove(launchSignal))) return cancelled;

        const response = await runHealthPatternPresentation({
          selected,
          consent,
          plan: question.plan,
          result,
          registry,
          references,
          window: owner.window,
          tools,
          signal: launchSignal,
          actionCurrent,
          selectedCurrent: async () =>
            (await selectedCurrent()) && (await reproveScope(launchSignal)),
        });
        if (!actionCurrent()) return cancelled;
        if (response.status === 'cancelled') return cancelled;
        if (response.status !== 'result')
          return response.status === 'consent_required'
            ? { status: 'denied' }
            : safeFailure;
        if (!(await reprove(launchSignal))) return cancelled;
        const ready: PatternResult = Object.freeze({
          status:
            result.status === 'no_meaningful_difference'
              ? 'no-meaningful-difference'
              : 'ready',
          question,
          window: owner.window,
          presentation: response.value,
          references: Object.freeze(references),
          comparison: healthPatternDisplayFacts(result),
        });
        receipts.register(ready, {
          registry,
          reproveSourceOwner,
          reproveScope: async signal =>
            selectionCurrent() &&
            (await reproveScope(signal)) &&
            selectionCurrent(),
          providerId: selected.provider.id,
          modelId: selected.modelId,
        });
        return ready;
      } catch (error) {
        if (!actionCurrent()) return cancelled;
        return error instanceof AiProviderSelectionError
          ? {
              status: 'model-unavailable',
              providerErrorCode: error.providerErrorCode,
            }
          : safeFailure;
      } finally {
        unsubscribeSelection?.();
        if (active === linked.controller) active = undefined;
        linked.dispose();
      }
    },
  };
}
