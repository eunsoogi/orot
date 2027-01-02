import { conversationCheckpointPauseReason } from '../../ragConversation/conversationCheckpointInterruption';
import { createMultiAgentPauseController } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import type { JsonValue } from '@orot/model-runtime';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { ConversationContinuationIdentity } from '../../storage/conversationWorkflowContinuationIdentity';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import { openConversationRecovery } from '../../storage/openConversationRecovery';
import { runCommittedActionConversationWorkflow } from '../../ragConversation/runCommittedActionConversationWorkflow';
import { readConversationColdCallIds } from '../../storage/optionalConversationColdCapture';
import { restoreColdRagConversationFactory } from './restoreColdRagConversationFactory';
import {
  coldPossibilityIntent,
  readColdRagCompletion,
} from './coldRagCompletion';
import { createConversationRetentionBridge } from './conversationRetentionBridge';
import { runColdConversationWorkflow } from '../../ragConversation/runColdConversationWorkflow';
import { conversationWorkflowOutcome } from '../../ragConversation/conversationWorkflowOutcome';
import { webSearchStatus } from '../../ragConversation/unreadSourceNotice';
import type { ToolReferenceScopeSnapshot } from './toolReferenceScopeSnapshot';
import { conversationRunInvocation } from './conversationRunOptions';
import {
  answerMemoryOutcome,
  finishConversationWorkflow,
} from './finishConversationWorkflow';
import { conversationRetentionHistoryOptions } from './freshConversationDialogue';
import { activeConversationOperationOwner } from '../../storage/activeConversationOperationOwner';
import { assertRetainedOwner, coldRunCapture } from './coldRunSupport';
import { restoredTurnObserver } from './restoredTurnObserver';
import * as background from './conversationBackgroundProvider';
import { resolveConversationSelection } from './conversationVoiceSelection';
import {
  armPossibilityAttempt,
  type PossibilityAttempt,
} from '../../conversationTools/possibilityOriginalReceipt';
/** Explicit Continue endpoint. It never invokes send, initial retrieval, or creates another request.
 * The retained turn owns returned readers, renewed explicit Continue, and the normal terminal/save lifetime.
 */
export async function resumeColdRagConversation(input: {
  /** Runs every check of a tap and stops before the claim: nothing is stored
   * or sent, and the saved point stays as it is. */
  checkOnly?: true;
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
  const { database, identity, dependencies: deps } = input;
  let { observer } = input;
  let saves: { dispose(): void } | undefined;
  assertRetainedOwner(input);
  const linked = background.scope(input.signal, observer);
  const signal = linked.controller.signal;
  try {
    const opened = await openConversationRecovery(database, identity, signal);
    const descriptor = opened?.descriptor;
    if (!descriptor || signal.aborted)
      throw new Error('Cold continuation unavailable.');
    observer = await restoredTurnObserver({
      descriptor,
      observer,
      data: await deps.loadLocalData(),
      signal,
    });
    const checkSelection = async (
      resolve: RagConversationServiceDependencies['selectedAi'],
    ) => {
      const selected = await resolveConversationSelection(observer, () =>
        resolve(input.checkOnly ? undefined : signal),
      );
      if (signal.aborted) throw new Error('Cold selection cancelled.');
      if (!selected) throw new Error('Cold selection changed.');
      return selected;
    };
    const selectReport = deps.selectedAiForReport;
    const factory = await restoreColdRagConversationFactory({
      descriptor,
      signal,
      observer,
      owner: () =>
        activeConversationOperationOwner(database, descriptor.manifest),
      dependencies: {
        ...deps,
        consent: background.consent(deps.consent, observer),
        queryConsent: background.consent(deps.queryConsent, observer),
        selectedAi: () => checkSelection(deps.selectedAi),
        selectedAiForReport:
          selectReport &&
          (active => checkSelection(() => selectReport(active))),
      },
      // A record that changed since the pause removes its saved call from the
      // history. The waiting answer still owns what that call read.
      readKnownCallIds: async () => [
        ...new Set([
          ...(
            descriptor.reconstruction
              .scope as unknown as ToolReferenceScopeSnapshot
          ).knownCallIds,
          ...(await readConversationColdCallIds(
            database,
            identity,
            descriptor.manifest.operationRunId,
          )),
        ]),
      ],
    });
    saves = factory.saves;
    const completion = readColdRagCompletion(
      descriptor.reconstruction,
      factory.registry,
      signal,
    );
    const retention = createConversationRetentionBridge({
      observer,
      registry: factory.registry,
      question: descriptor.request,
      submittedInput: factory.submittedInput,
      providerId: factory.options.execution.providerId,
      modelId: factory.options.execution.modelId,
      entryContext: completion.entryContext ?? undefined,
      ...(factory.currentHistory
        ? {
            currentHistory: () =>
              conversationRetentionHistoryOptions(factory.currentHistory!()),
          }
        : {}),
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
    observer.onWorkflowPauseController?.(() => pause.requestPause());
    let possibilityAttempt: PossibilityAttempt | undefined;
    let explicitPossibilityChoice = false;
    const runInput = {
      checkOnly: input.checkOnly,
      database,
      descriptor,
      options: factory.options,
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
      capture: coldRunCapture(factory, completion),
    };
    const result = opened?.actionRecovery
      ? await runCommittedActionConversationWorkflow({
          ...runInput,
          actionRecovery: opened.actionRecovery,
        })
      : await runColdConversationWorkflow(runInput);
    if (result.status === 'ready') return result;
    if (result.status === 'paused')
      return {
        status: 'paused' as const,
        reason: conversationCheckpointPauseReason(
          result.checkpoint.awaitingAuthorization,
        ),
        attempt: descriptor.attempt + 1,
      };
    const searchStatus = webSearchStatus(result);
    const outcome = await conversationWorkflowOutcome(
      result,
      {
        workflow: factory.options,
        explicitPossibilityChoice,
        resumed: true,
        resolveLocalEvidenceIdentity: reference =>
          factory.registry.resolve(reference),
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
      outcome: answerMemoryOutcome(outcome, factory.saves.saved()),
      priorDialogueOmitted: factory.currentHistory?.().noticeOmitted === true,
      observer,
      retention,
      signal,
      generated: factory.bundle.generated,
      localRetrievalFailed: () =>
        completion.localRetrievalFailed ||
        factory.bundle.localRetrievalFailed(),
      publicSearch: {
        status:
          searchStatus && searchStatus !== 'pending'
            ? searchStatus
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
    saves?.dispose();
    linked.dispose();
  }
}
