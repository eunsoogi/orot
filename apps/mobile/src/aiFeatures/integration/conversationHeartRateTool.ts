import { prepareWorkoutHeartRateEvidence } from './overviewWorkoutHeartRateEvidence';
import { conversationHeartRateToolInput } from './conversationHeartRateToolInput';
import type { TypedHeartRateDispatch } from './typedHeartRateReusePolicy';
import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import { supportedTypedHeartRatePeriod } from '../../healthEvidence/typedHeartRateWindow';
import { parseHealthContextScope } from '../../healthEvidence/healthContext/scope';
import type {
  ConversationToolContext,
  ProtectedConversationToolRead,
} from '../../conversationTools/conversationToolContext';
import {
  admitConversationHeartRateRequest,
  parseConversationHeartRateRequest,
} from './conversationHeartRateRequest';
import { registerHealthContextEvidence } from './healthContextEvidence';
import type { createTypedHeartRateModelOwner } from './conversationHeartRateModelOwner';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { registerOverviewHeartRateEvidence } from './overviewHeartRateEvidence';
import { localQueryTimestampKey } from '@orot/storage';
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
  readonly readOverviewHeartRate?: AiFeatureLocalData['readOverviewHeartRateSource'];
  readonly readOverviewWorkoutHeartRate?: AiFeatureLocalData['readOverviewWorkoutHeartRateSource'];
  readonly model: NonNullable<
    ReturnType<typeof createTypedHeartRateModelOwner>
  >;
}): EvidenceSearchTool {
  let consumed = false;
  const {
    observer,
    owner,
    model,
    readOverviewWorkoutHeartRate: readWorkout,
  } = input;
  return {
    id: 'local-typed-heart-rate',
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
      const current = () =>
        !owner.signal.aborted &&
        !request.signal.aborted &&
        model.current() &&
        observer.expectedConversationModel?.isCurrent?.() !== false;
      const confirmNativeProtection = async () => {
        if (!current()) return false;
        try {
          return (await input.protectedDataAvailable()) === true && current();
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
            current()
          );
        } catch {
          return false;
        }
      };
      const { view, ...scopeInput } = request.input;
      const proposed = parseConversationHeartRateRequest(scopeInput);
      if (view !== undefined && view !== 'overview_heart_rate')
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
      if (workout && (view !== 'overview_heart_rate' || !readWorkout))
        return empty('workout_heart_rate_exact_association_unavailable');
      const { category, ...window } = proposed;
      if (
        !supportedTypedHeartRatePeriod(window.fromInclusive, window.toExclusive)
      )
        return empty(
          'typed_heart_rate_scope_too_large_request_narrower_period',
        );
      const scope = parseHealthContextScope({
        kind: 'health_context_period',
        version: 1,
        topic: 'measurements',
        window: {
          ...window,
          timeZone: 'UTC',
          typedHeartRateCategory: category,
        },
      });
      if (
        (!workout && !scope) ||
        !observer.confirmTypedHeartRate ||
        !(await confirmedCurrent()) ||
        consumed
      )
        return empty('typed_heart_rate_scope_not_admitted');
      // Retire this one-use authorization before awaiting the prompt or reading any records.
      consumed = true;
      observer.onApprovalWait?.(true);
      let approved: boolean;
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
      const overview = view === 'overview_heart_rate';
      const gap = overview
        ? 'overview_heart_rate_unavailable'
        : 'typed_heart_rate_proof_unavailable';
      let register: (
        registry: LocalEvidenceReferenceRegistry,
      ) => EvidenceBatch['items'][number];
      if (category === 'workout_heart_rate') {
        const proof = await readWorkout?.(window, request.signal, current);
        const candidate =
          proof && (await prepareWorkoutHeartRateEvidence(proof));
        if (!candidate || !current()) return empty(gap);
        register = candidate;
      } else if (overview) {
        const prepared = await input.readOverviewHeartRate?.(
          request.signal,
          current,
          category,
        );
        if (
          !prepared ||
          localQueryTimestampKey(prepared.interval.fromInclusive) <
            localQueryTimestampKey(proposed.fromInclusive) ||
          localQueryTimestampKey(prepared.interval.toExclusive) >
            localQueryTimestampKey(proposed.toExclusive)
        )
          return empty(gap);
        register = registry =>
          registerOverviewHeartRateEvidence(registry, prepared);
      } else {
        if (!scope) return empty(gap);
        const report = await input.read(
          scope.window,
          [scope.topic],
          request.signal,
        );
        if (report.limitations.includes('typed_heart_rate_scope_too_large'))
          return empty(
            'typed_heart_rate_scope_too_large_request_narrower_period',
          );
        if (
          report.typedHeartRate?.category !== category ||
          !(await confirmedCurrent())
        )
          return empty(gap);
        register = registry =>
          registerHealthContextEvidence({
            read: input.read,
            scope,
            report,
            registry,
          });
      }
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
          !(await confirmNativeProtection()) ||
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
          confirmDispatch: confirmNativeProtection,
        });
        return batch([evidence], []);
      } finally {
        witness.dispose();
      }
    },
  };
}
