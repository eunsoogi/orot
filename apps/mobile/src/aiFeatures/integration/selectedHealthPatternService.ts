import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import { healthPatternDisplayFacts } from '../../healthEvidence/healthContext/healthPatternComparison';
import {
  selectedPatternComparisonEvidence,
  validSelectedPatternWindow,
} from './selectedHealthPatternEvidence';
import { createHealthPatternResultReceipts } from './healthPatternResultReceipts';
import {
  startSelectedPatternScopeAction,
  type SelectedPatternScopeAction,
} from './selectedPatternScopeAction';
import {
  runHealthPatternPresentation,
  type PatternPresentation,
} from './healthPatternAnswerTask';
import type { HealthPatternToolSource } from './healthPatternSharedTools';
export type {
  HealthPatternQuestionOwner,
  SelectedHealthPatternOutcome,
} from './selectedHealthPatternTypes';
import {
  selectionIdentity,
  type PatternAiSelector,
  type PatternLaunchInput,
  type Question,
  type PatternResult,
  type HealthPatternQuestionOwner,
  type SelectedHealthPatternOutcome,
} from './selectedHealthPatternTypes';
import { stableJson } from './evidenceUtils';
import { admitModelRequest } from './admitModelRequest';
import { apiOptionOwner } from '../../providers/apiKey/apiKeySelectionOptions';
import { createHealthPatternRunCause } from './healthPatternRunCause';
import { reportHealthPatternOutcome } from './healthPatternOutcomeDiagnostic';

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
  let active: SelectedPatternScopeAction | undefined;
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
      if (!validSelectedPatternWindow(owner.window)) return false;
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
      input: PatternLaunchInput,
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
      const { action, linked, previousCleanup } =
        startSelectedPatternScopeAction(active, input.signal);
      active = action;
      const { signal: launchSignal } = action.controller;
      let retired = false;
      let selectionCurrent = () => true;
      let unsubscribeSelection: (() => void) | undefined;
      const ownsAction = () =>
        !retired &&
        active === action &&
        !launchSignal.aborted &&
        input.isCurrent() &&
        owner.isCurrent() &&
        owner.stamp === stableJson(question);
      const actionCurrent = () => {
        retired ||= !ownsAction() || !selectionCurrent();
        return !retired;
      };
      const cause = createHealthPatternRunCause(actionCurrent);
      try {
        // Await predecessor-owned source cleanup, never its model response.
        if (previousCleanup) await previousCleanup;
        if (!actionCurrent()) return cancelled;
        const selected = await selectedAi(launchSignal, ownsAction);
        const witness = selected.onDeviceSelectionWitness;
        const account = apiOptionOwner(selected.option);
        // Keep the resolver's captured owner across the saved-choice lookup.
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
        const selectedCurrent = async () => {
          if (!actionCurrent()) return false;
          const latest = await selectedAi(
            launchSignal,
            actionCurrent,
            'report-membership',
          );
          return cause.selectionCurrent(selectionIdentity(latest) === identity);
        };
        const scope = Object.freeze({ window: owner.window });
        const details = await cause.reading(() =>
          owner.readSelectedSeries(question.plan, scope, {
            signal: launchSignal,
            isCurrent: actionCurrent,
            registerScopeCleanup: cleanup =>
              actionCurrent() && action.run.own(cleanup),
          }),
        );
        if (!actionCurrent()) return cancelled;
        if (details.status === 'failed')
          return { status: 'failed', kind: 'retrieval_failed' };
        if (details.status !== 'ready')
          return details.status === 'denied'
            ? { status: 'denied' }
            : noComparison;
        const compared = await selectedPatternComparisonEvidence(
          question.plan,
          scope,
          details,
          actionCurrent,
        );
        if (!actionCurrent()) return cancelled;
        if (!compared) return noComparison;
        const { result, references } = compared;
        const { registry, reproveScope, reproveSourceOwner } = details;
        const recordsCurrent = (signal: AbortSignal) =>
          cause.recordsCurrent(details, references, signal);
        const reprove = async (signal: AbortSignal) =>
          !signal.aborted &&
          (await selectedCurrent()) &&
          (await recordsCurrent(signal)) &&
          actionCurrent();
        if (!(await reprove(launchSignal))) return cause.stopped();

        // Build the app-owned presentation and original reference receipt once,
        // after the graph has validated the actual writer. A production turn
        // publishes it while that same grant is still live.
        const makeResult = (presentation: PatternPresentation) => {
          const ready: PatternResult = Object.freeze({
            status:
              result.status === 'no_meaningful_difference'
                ? 'no-meaningful-difference'
                : 'ready',
            question,
            window: owner.window,
            presentation,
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
        };
        let published: PatternResult | undefined;
        const publish = input.publish;
        const response = await runHealthPatternPresentation({
          selected: {
            ...selected,
            provider: admitModelRequest(
              selected.provider,
              input.beforeModelRequest,
            ),
          },
          consent,
          plan: question.plan,
          result,
          registry,
          references,
          window: owner.window,
          tools: action.tools(cause.tools(tools)),
          signal: launchSignal,
          actionCurrent,
          selectedCurrent: async () =>
            (await selectedCurrent()) && (await recordsCurrent(launchSignal)),
          publish: publish
            ? async ({ value }, authority) => {
                if (!actionCurrent()) return 'stale_evidence';
                if (!authority.isCurrent()) return 'consent_required';
                const ready = makeResult(value);
                const publication = await publish(ready, authority);
                if (publication === 'published') published = ready;
                return publication;
              }
            : undefined,
        });
        reportHealthPatternOutcome(response);
        const ended = cause.ended(response);
        if (ended || response.status !== 'result') return ended ?? cancelled;
        if (!publish && !(await reprove(launchSignal))) return cause.stopped();
        return publish
          ? (published ?? { status: 'failed', kind: 'validation_failed' })
          : makeResult(response.value);
      } catch (error) {
        return cause.thrown(error);
      } finally {
        await action.run.dispose();
        unsubscribeSelection?.();
        if (active === action) active = undefined;
        linked.dispose();
      }
    },
  };
}
