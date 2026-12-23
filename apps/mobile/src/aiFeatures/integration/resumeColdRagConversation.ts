import { conversationCheckpointPauseReason } from '../../ragConversation/conversationCheckpointInterruption';
import { createMultiAgentPauseController } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { ConversationContinuationIdentity } from '../../storage/conversationWorkflowContinuationIdentity';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import { conversationSourcesChanged } from '../../storage/continuationSourcesChanged';
import { openConversationRecovery } from '../../storage/openConversationRecovery';
import { runCommittedActionConversationWorkflow } from '../../ragConversation/runCommittedActionConversationWorkflow';
import { readConversationColdCallIds } from '../../storage/optionalConversationColdCapture';
import { restoreColdRagConversationFactory } from './restoreColdRagConversationFactory';
import {
  coldPossibilityIntent,
  readColdRagCompletion,
} from './coldRagCompletion';
import { createConversationRetentionBridge } from './conversationRetentionBridge';
import { createEvidenceRefusal } from './evidenceRefusal';
import { runColdConversationWorkflow } from '../../ragConversation/runColdConversationWorkflow';
import { conversationWorkflowOutcome } from '../../ragConversation/conversationWorkflowOutcome';
import { conversationRunInvocation } from './conversationRunOptions';
import { finishConversationWorkflow } from './finishConversationWorkflow';
import * as background from './conversationBackgroundProvider';
import { resolveConversationSelection } from './conversationVoiceSelection';
import {
  armPossibilityAttempt,
  type PossibilityAttempt,
} from '../../conversationTools/possibilityOriginalReceipt';

/** Explicit Continue endpoint. It never invokes send, initial retrieval, or creates another request.
 * The caller adopts the retained turn and routes returned readers only to that turn's bubble.
 * A paused result remains interrupted; calling again requires another explicit Continue action.
 * The session lifetime owns normal terminal failure and pending-save settlement, as for live sends.
 */
export async function resumeColdRagConversation(input: {
  database: SqlDatabase;
  identity: ConversationContinuationIdentity;
  dependencies: RagConversationServiceDependencies;
  observer: RagConversationObserver;
  signal: AbortSignal;
  onRegistry?(
    owner: import('./coldConversationSourceResolvers').ColdConversationSourceOwner,
    registry: import('./evidenceRegistry').LocalEvidenceReferenceRegistry,
  ): void;
}) {
  const { database, identity, observer, dependencies: deps } = input;
  if (
    observer.retentionRequestId !== identity.requestId ||
    observer.retentionSession?.id !== identity.sessionId ||
    observer.retentionSession.version !== identity.sessionVersion ||
    !observer.onWorkflowPauseController ||
    !observer.onRetentionCandidate ||
    observer.photoInput ||
    input.signal.aborted
  )
    throw new Error('Cold retained owner unavailable.');
  const linked = background.scope(input.signal, observer);
  const signal = linked.controller.signal;
  try {
    const opened = await openConversationRecovery(database, identity, signal);
    const descriptor = opened?.descriptor;
    if (!descriptor || signal.aborted)
      throw new Error('Cold continuation unavailable.');
    const checkSelection = async (
      resolve: RagConversationServiceDependencies['selectedAi'],
    ) => {
      const selected = await resolveConversationSelection(observer, resolve);
      if (signal.aborted) throw new Error('Cold selection cancelled.');
      if (!selected) throw new Error('Cold selection changed.');
      return selected;
    };
    const selectReport = deps.selectedAiForReport;
    const factory = await restoreColdRagConversationFactory({
      descriptor,
      signal,
      observer,
      dependencies: {
        ...deps,
        consent: background.consent(deps.consent, observer),
        queryConsent: background.consent(deps.queryConsent, observer),
        selectedAi: () => checkSelection(deps.selectedAi),
        selectedAiForReport:
          selectReport &&
          (active => checkSelection(() => selectReport(active))),
      },
      readKnownCallIds: () =>
        readConversationColdCallIds(
          database,
          identity,
          descriptor.manifest.operationRunId,
        ),
    });
    const completion = await readColdRagCompletion(
      descriptor.reconstruction,
      factory.registry,
      signal,
      factory.dialogueCurrent,
    );
    const retention = createConversationRetentionBridge({
      observer,
      registry: factory.registry,
      question: descriptor.request,
      submittedInput: factory.submittedInput,
      providerId: factory.options.execution.providerId,
      modelId: factory.options.execution.modelId,
      entryContext: completion.entryContext ?? undefined,
      priorDialogue: completion.priorDialogue,
      ...(completion.historicalDialogueParents
        ? { historicalDialogueParents: completion.historicalDialogueParents }
        : {}),
      priorUserReports: completion.priorUserReports,
      ...(completion.priorDialogueOmitted
        ? { priorDialogueOmitted: true as const }
        : {}),
      signal,
    });
    const pause = createMultiAgentPauseController(observer.onDecisionKeptOpen);
    observer.onWorkflowPauseController(() => pause.requestPause());
    let possibilityAttempt: PossibilityAttempt | undefined;
    let explicitPossibilityChoice = false;
    const evidenceRefusal = createEvidenceRefusal(factory.registry, () =>
      conversationSourcesChanged(database, identity.requestId),
    );
    const runInput = {
      database,
      descriptor,
      options: evidenceRefusal.watch(factory.options),
      invocation: {
        ...conversationRunInvocation(
          observer,
          true,
          factory.registry,
          factory.options.execution,
          signal,
        ),
        pause,
      },
      validateSelection: factory.validateSelection,
      onSteeringReady: observer.onSteeringReady,
      onAdmittedContext: (context: JsonValue | undefined) => {
        const intent =
          !opened?.actionRecovery &&
          !factory.submittedInput &&
          !signal.aborted &&
          coldPossibilityIntent(context, completion.entryContext);
        if (!intent) {
          if (factory.admitNativeReport)
            throw new Error('Cold report owner unavailable.');
          return;
        }
        factory.admitNativeReport?.bind();
        possibilityAttempt = armPossibilityAttempt(context, descriptor.request);
        // Typed turns can arm a report attempt without becoming an app action.
        explicitPossibilityChoice =
          intent === 'explicit' && !!possibilityAttempt;
      },
      onClaim: () =>
        input.onRegistry?.(
          { ...identity, operationRunId: descriptor.manifest.operationRunId },
          factory.registry,
        ),
      capture: async (
        batches: readonly import('@orot/agent-runtime').EvidenceBatch[],
      ) => {
        if (
          factory.bundle.generated.hasUnsupportedPagingState() &&
          !factory.bundle.generated.artifactPagingSnapshot
        )
          throw new Error('Cold paging reconstruction unavailable.');
        return {
          ...(await factory.capture(batches)),
          completion: {
            ...completion,
            localRetrievalFailed:
              completion.localRetrievalFailed ||
              factory.bundle.localRetrievalFailed(),
          } as unknown as JsonObject,
        };
      },
    };
    const result = opened?.actionRecovery
      ? await runCommittedActionConversationWorkflow({
          ...runInput,
          actionRecovery: opened.actionRecovery,
        })
      : await runColdConversationWorkflow(runInput);
    if (result.status === 'paused')
      return {
        status: 'paused' as const,
        reason: conversationCheckpointPauseReason(
          result.checkpoint.awaitingAuthorization,
        ),
        attempt: descriptor.attempt + 1,
      };
    const outcome = await conversationWorkflowOutcome(
      result,
      {
        workflow: factory.options,
        explicitPossibilityChoice,
        resolveLocalEvidenceIdentity: reference =>
          factory.registry.resolve(reference),
        readHistoricalArtifact: (reference, current) =>
          factory.registry.readSource(reference, current),
        onValidatedEvidence: references =>
          retention.onValidatedEvidence([
            ...references,
            ...completion.historySources,
            ...completion.reportReferences,
          ]),
      },
      signal,
      possibilityAttempt,
    );
    const finished = await finishConversationWorkflow({
      outcome,
      observer,
      retention,
      signal,
      generated: factory.bundle.generated,
      localRetrievalFailed: () =>
        completion.localRetrievalFailed ||
        factory.bundle.localRetrievalFailed(),
      historyIsCurrent: factory.historyIsCurrent,
      evidenceRefusal,
      reportIsCurrent: completion.reportReferences.length
        ? factory.historyIsCurrent
        : undefined,
      publicSearch: {
        status:
          result.checkpoint.initialSearchStatus &&
          result.checkpoint.initialSearchStatus !== 'pending'
            ? result.checkpoint.initialSearchStatus
            : (factory.publicSearch?.status ?? 'unavailable'),
      },
      skipPublicSearchNotice:
        !descriptor.request || factory.publicSearch?.literatureOnly,
    });
    // This private registry must not replace the global alias map: aliases can overlap between requests.
    return {
      status: 'completed' as const,
      outcome: finished,
      registry: factory.registry,
    };
  } finally {
    linked.dispose();
  }
}
