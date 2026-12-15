import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { admitOverviewHeartRateComparison } from './overviewHeartRateComparisonRead';
import { overviewHeartRateComparisonView } from './overviewStepChangeFact';
import { conversationHeartRateToolInput } from './conversationHeartRateToolInput';
import type { TypedHeartRateDispatch } from './typedHeartRateReusePolicy';
import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import { supportedTypedHeartRatePeriod } from '../../healthEvidence/typedHeartRateWindow';
import type {
  ConversationToolContext,
  ProtectedConversationToolRead,
} from '../../conversationTools/conversationToolContext';
import {
  admitConversationHeartRateRequest,
  parseConversationHeartRateRequest,
  conversationHeartRateScope,
} from './conversationHeartRateRequest';
import { prepareConversationHeartRateCandidate } from './prepareConversationHeartRateCandidate';
import type { createTypedHeartRateModelOwner } from './conversationHeartRateModelOwner';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { AiFeatureLocalData } from './localData';

/** Model input proposes a metric and period. Only the current composer can grant the protected read. */
export function createConversationHeartRateTool(input: {
  readonly read: HealthContextReader;
  readonly protectedDataAvailable: ProtectedConversationToolRead;
  readonly acquireSourceEpoch: () =>
    { current(): boolean; dispose(): void } | undefined;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly owner: {
    readonly operationRunId: string;
    readonly signal: AbortSignal;
  };
  readonly observer: Pick<
    ConversationToolContext,
    'onApprovalWait' | 'expectedConversationModel' | 'confirmTypedHeartRate'
  >;
  readonly dispatch: TypedHeartRateDispatch;
  readonly readOverviewWorkoutHeartRate?: AiFeatureLocalData['readOverviewWorkoutHeartRateSource'];
  readonly readOverviewComparison?: AiFeatureLocalData['readOverviewStepChangeSource'];
  readonly readOverviewHeartRate?: AiFeatureLocalData['readOverviewHeartRateSource'];
  readonly model: NonNullable<
    ReturnType<typeof createTypedHeartRateModelOwner>
  >;
}): EvidenceSearchTool {
  let consumed = false;
  const { observer, owner, model } = input;
  return {
    id: conversationToolIds.heartRate,
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    ...conversationHeartRateToolInput,
    async search(request) {
      const batch = (
        items: EvidenceBatch['items'],
        gaps: string[],
      ): EvidenceBatch => ({
        items,
        coverage: [
          {
            sourceKind: 'personal_record',
            searchedSourceIds: items.map(item => item.sourceId),
            gaps,
            truncated: false,
            resultLimit: request.resultLimit,
            returnedCount: items.length,
          },
        ],
        conflicts: [],
      });
      const empty = (gap: string) => batch([], [gap]);
      // Retention revalidation runs in finishRagConversation after
      // workflowRunControl.dispose() aborts request.signal on normal graph completion.
      // Bind proof liveness to owner.signal while tool execution and dispatch keep
      // request.signal so workflow cancellation/timeouts still block tool output.
      const ownerCurrent = () =>
        !owner.signal.aborted &&
        model.current() &&
        observer.expectedConversationModel?.isCurrent?.() !== false;
      const current = () => ownerCurrent() && !request.signal.aborted;
      let comparison: Awaited<
        ReturnType<typeof admitOverviewHeartRateComparison>
      >;
      const confirmNativeProtection = async () => {
        if (!current()) return false;
        try {
          return (
            (await input.protectedDataAvailable()) === true &&
            (!comparison || (await comparison.confirm())) &&
            current()
          );
        } catch {
          return false;
        }
      };
      const confirmedCurrent = async () => {
        if (!current()) return false;
        try {
          return (
            (await input.protectedDataAvailable()) === true &&
            (await model.recheck()) &&
            (await observer.expectedConversationModel?.isDurablyCurrent?.()) !==
              false &&
            (!comparison || (await comparison.confirm())) &&
            current()
          );
        } catch {
          return false;
        }
      };
      const { view, ...scopeInput } = request.input;
      const proposed = parseConversationHeartRateRequest(scopeInput);
      const comparing = view === overviewHeartRateComparisonView;
      if (view !== undefined && view !== 'overview_heart_rate' && !comparing)
        return empty('typed_heart_rate_scope_not_admitted');
      if (
        !proposed ||
        !current() ||
        request.resultLimit < 1 ||
        !admitConversationHeartRateRequest(
          { ...request, input: scopeInput },
          {
            ...owner,
            scope: proposed,
          },
        )
      )
        return empty('typed_heart_rate_scope_not_admitted');
      const workout = proposed.category === 'workout_heart_rate';
      if (
        workout &&
        (view !== 'overview_heart_rate' || !input.readOverviewWorkoutHeartRate)
      )
        return empty('workout_heart_rate_exact_association_unavailable');
      const { fromInclusive, toExclusive } = proposed;
      if (!supportedTypedHeartRatePeriod(fromInclusive, toExclusive))
        return empty(
          'typed_heart_rate_scope_too_large_request_narrower_period',
        );
      const scope = conversationHeartRateScope(proposed);
      if (
        (!workout && !scope) ||
        !observer.confirmTypedHeartRate ||
        !(await confirmedCurrent())
      )
        return empty('typed_heart_rate_scope_not_admitted');
      const comparisonGap = 'overview_heart_rate_comparison_unavailable';
      comparison = comparing
        ? await admitOverviewHeartRateComparison(
            proposed,
            input.readOverviewComparison,
            ownerCurrent,
          )
        : undefined;
      if (comparing && !comparison) return empty(comparisonGap);
      // Retire this one-use authorization before awaiting the prompt or reading any records.
      if (consumed) return empty('typed_heart_rate_scope_not_admitted');
      consumed = true;
      let approved: boolean;
      observer.onApprovalWait?.(true);
      try {
        approved = await observer.confirmTypedHeartRate(
          workout ? { ...proposed, view: 'overview_heart_rate' } : proposed,
          model.details,
          request.signal,
        );
      } finally {
        observer.onApprovalWait?.(false);
      }
      if (!approved) {
        // A declined scope must not cause the model to fetch equivalent generic data in this turn.
        return { status: 'consent_required' };
      }
      if (!(await confirmedCurrent()))
        return empty('typed_heart_rate_scope_not_admitted');
      const gap = comparing
        ? comparisonGap
        : view === 'overview_heart_rate'
          ? 'overview_heart_rate_unavailable'
          : 'typed_heart_rate_proof_unavailable';
      const candidate = await prepareConversationHeartRateCandidate({
        sources: input,
        proposed,
        scope,
        comparison,
        overview: view === 'overview_heart_rate',
        signal: request.signal,
        ownerSignal: owner.signal,
        ownerCurrent,
        current,
        confirmedCurrent,
      });
      if (!candidate || 'gap' in candidate) return empty(candidate?.gap ?? gap);
      const { register, confirmProtection } = candidate;
      const confirmRelease = confirmProtection
        ? async () =>
            (await confirmNativeProtection()) && (await confirmProtection())
        : confirmNativeProtection;
      const staged = new LocalEvidenceReferenceRegistry();
      const proof = register(staged);
      // Protect the tool's local result as well as the later provider dispatch.
      // The final recipient/protection checks can suspend after SQL reproof.
      const witness = input.acquireSourceEpoch();
      if (!witness) return empty(gap);
      try {
        if (
          !(await staged.revalidateEvidence([proof], request.signal)) ||
          !(await confirmedCurrent()) ||
          !(await confirmRelease()) ||
          !current() ||
          !witness.current() ||
          input.dispatch.active()
        )
          return empty(gap);
        // Denied or stale proofs never enter the shared citation registry.
        const evidence = register(input.registry);
        input.dispatch.bind(evidence, current, confirmedCurrent, {
          acquire: input.acquireSourceEpoch,
          reprove: signal =>
            input.registry.revalidateEvidence([evidence], signal),
          confirmDispatch: confirmRelease,
          confirmRevalidation: workout ? confirmRelease : undefined,
        });
        return batch([evidence], []);
      } finally {
        witness.dispose();
      }
    },
  };
}
