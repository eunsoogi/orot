import { overviewConsultedConversationRunner as overviewRunner } from './overviewConsultedPossibility';
import { historyHasDurableContext } from './freshConversationDialogue';
import { startPreparedRagOpening as start } from './preparedOpeningConsent';
import { conversationPublicSearchPlan as planSearch } from './conversationPublicSearchPlan';
import { prepareLiveRagContinuation as continuationFor } from './liveRagConversationCapture';
import { prepareConversationMutation } from './prepareConversationMutation';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import * as finish from './finishConversationWorkflow';
import type { RagConversationMessage } from '../../ragConversation/task';
import * as background from './conversationBackgroundProvider';
import { operationRunId } from './featureRunIdentity';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import { isolateSelectedRecordingTurn as isolate } from './selectedRecordingConversation';
import { withProviderStage } from '../../providers/diagnostics';
import { ragConversationFailure } from './ragConversationFailure';
import { createConversationRetentionBridge } from './conversationRetentionBridge';
import * as run from './conversationRunOptions';
import type { ConversationEntryContext } from './conversationIntent';
import { spokenPossibilityFollowup } from './conversationEntryLanes';
import { conversationEarlyResponse } from './conversationEarlyResponse';
import { prepareOverviewPossibilityHistory as prepareConversationHistory } from './overviewConsultedPossibilityOwner';
import * as voiceSelection from './conversationVoiceSelection';
import { prepareConversationPhoto as preparePhoto } from './conversationPhotoService';
import * as targets from './conversationEntryTargets';
import { conversationExternalEvidence } from '../../conversationTools/conversationExternalEvidence';
import { captureOverviewDailyReportProtection } from '../../ragConversation/conversationToolProtection';
export function createRagConversationService(
  deps: RagConversationServiceDependencies,
) {
  const { loadLocalData, registry } = deps;
  async function sendRagMessage(
    question: string,
    previousMessages: readonly RagConversationMessage[],
    parentSignal?: AbortSignal,
    observer?: import('../../ragConversation/service').RagConversationObserver,
    entry?: ConversationEntryContext,
  ): Promise<import('../../ragConversation/service').RagConversationOutcome> {
    const request = question.trim();
    const photo = background.photo(observer);
    if (!voiceSelection.validConversationInput(request, photo))
      return { status: 'failure', kind: 'validation_failed' };
    const linked = background.scope(parentSignal, observer);
    const signal = linked.controller.signal;
    const consent = background.consent(deps.consent, observer);
    const queryConsent = background.consent(deps.queryConsent, observer);
    let opening: ReturnType<typeof start> | undefined;
    let stage: 'selection' | 'data' | 'workflow' = 'data';
    try {
      const target = await targets.resolveConversationTargets({
        loadLocalData,
        resolveDailyReport: deps.resolveDailyReport,
        registry,
        context: entry,
        signal,
      });
      if (target.failure)
        return voiceSelection.conversationTargetFailure(signal, target.failure);
      const report = target.report;
      stage = 'selection';
      if (!report && !photo) {
        const early = await conversationEarlyResponse({
          question: request,
          observer,
          loadLocalData,
          targetData: target.data,
          registry,
          signal,
          onData: () => (stage = 'data'),
        });
        if (early) return early;
      }
      stage = 'selection';
      const owner = { entry, observer, parentSignal, hasPhoto: !!photo };
      const model = await voiceSelection.resolveRagModel(deps, signal, owner);
      const { selected, selectedAi } = model;
      if (!selected) return { status: 'failure', kind: 'consent_required' };
      const scope = { current: report?.isCurrent, entryContext: entry };
      opening = start(selected, request, observer, consent, signal, scope);
      stage = 'data';
      const data =
        target.data ?? (await withProviderStage('rag', 'data', loadLocalData));
      const photoEvidence = await preparePhoto({
        photo,
        question: request,
        sessionId: observer?.retentionSession?.id,
        selected,
        data,
        registry,
        signal,
      });
      const preparedHistory = await prepareConversationHistory(
        {
          messages: previousMessages,
          session: observer?.retentionSession,
          retainedHistory: observer?.retainedHistory,
          retainedVoiceCallIds: observer?.retainedVoiceCallIds,
          data,
          registry,
          signal,
        },
        report,
        { entry, hasPhoto: !!photo, question: request },
        selected,
      );
      const prepared =
        (await preparedHistory.prepareAfterOpening(opening)) ?? preparedHistory;
      const external = conversationExternalEvidence({
        ...deps,
        selected,
        consent,
        queryConsent,
        observer,
        researchInputs: prepared.researchInputs,
        ...prepared.externalResearchScope,
      });
      const searchPlan = await planSearch({
        external,
        observer,
        runId: deps.createOperationRunId?.() ?? operationRunId(),
        question: request,
        entryIntent: entry?.intent,
        signal,
        continuation: await continuationFor(
          observer,
          selected,
          selectedAi,
          { registry, tracker: prepared.researchInputs, external, signal },
          () => ({
            history,
            entryContext: entry,
            reportReferences: report?.items ?? [],
            localRetrievalFailed: bundle.localRetrievalFailed(),
            ...bundle.generated.coldPaging(),
            publicSearch: searchPlan.coldSearch,
          }),
        ),
      });
      if (searchPlan.eager.status === 'cancelled') return run.cancelled;
      const bundle = createConversationToolBundle({
        data,
        registry,
        observer,
        researchInputs: prepared.researchInputs,
        externalTools: external.tools,
        selected,
        captureOverviewDailyReportProtection,
        overviewDailyReport: deps.overviewDailyReport,
        ...searchPlan.toolPolicy,
      });
      const baseExecution = bundle.prepareExecution({
        selected,
        operationRunId: searchPlan.operationRunId,
        consent,
        external,
      });
      const { history, historyIsCurrent, guardHistory } =
        await preparedHistory.forExecution(baseExecution);
      const retention = createConversationRetentionBridge({
        observer,
        registry,
        question: request,
        ...(photo ? { submittedInput: photo.submitted } : {}),
        providerId: selected.provider.id,
        modelId: selected.modelId,
        entryContext: entry,
        ...run.conversationRetentionHistoryOptions(history),
        signal,
      });
      stage = 'workflow';
      if (!(await historyIsCurrent()))
        return { status: 'failure', kind: 'retrieval_failed' };
      const mutation = await prepareConversationMutation(signal, {
        baseExecution,
        readFacts: bundle.readFacts,
        photo,
        photoEvidence,
        selected,
        data,
        registry,
        observer,
        question: request,
        history,
        remoteMemory: !searchPlan.literatureOnly && (entry ?? true),
      });
      if (mutation.missingTarget) return mutation.missingTarget;
      const main = overviewRunner(deps, selected, signal, {
        observer,
        entryContext: entry,
        parentSignal,
        enteredWithHistory: previousMessages.length > 0,
        hasHealthWindow: typeof data.resolveHealthContextWindow === 'function',
      });
      const outcome = await main(
        run.conversationRunRequest({
          continuation: searchPlan.continuation,
          onInitialSearchStatus: searchPlan.onInitialSearchStatus,
          question: request,
          photoEvidence,
          entryContext: entry,
          inputOrigin: observer?.inputOrigin,
          authoredCurrentRequest: spokenPossibilityFollowup(entry, observer),
          analysisSelection: selected,
          targetVisitEvidence: target.evidence,
          dailyReportEvidence: report?.items,
          history,
          retention,
          rag: data.rag,
          search: searchPlan.eager,
          registry,
          workflow: {
            ...run.conversationRunWorkflow(
              opening.bindFinal?.(mutation.execution) ?? mutation.execution,
              historyIsCurrent,
              guardHistory,
              { ...searchPlan, ...run.liveConversationTurn(observer, request) },
            ),
            initialSearch: searchPlan.initialSearch,
          },
        }),
        run.conversationRunInvocation(
          opening.observeFinal?.(observer) ?? observer,
          Boolean(report || photo) || historyHasDurableContext(history),
          registry,
          { providerId: selected.provider.id, modelId: selected.modelId },
          run.modelCheckpointScope(signal, deps.consent, entry, photo),
        ),
      ).finally(opening.finalize(mutation.disposeAnswerMemory));
      return await finish.finishConversationWorkflow({
        outcome: finish.answerMemoryOutcome(outcome, mutation.memorySaved()),
        priorDialogueOmitted: history.noticeOmitted ?? history.omitted,
        observer,
        generated: bundle.generated,
        localRetrievalFailed: bundle.localRetrievalFailed,
        historyIsCurrent,
        evidenceRefusal: searchPlan.continuation?.evidenceRefusal,
        publicSearch: searchPlan.currentSearch,
        skipPublicSearchNotice: !request || searchPlan.literatureOnly,
        retention,
        signal,
        reportIsCurrent: report?.isCurrent,
      });
    } catch (error) {
      return ragConversationFailure(error, signal, stage);
    } finally {
      opening?.dispose();
      linked.dispose();
    }
  }
  return run.observeConversationReceiptTiming(isolate(deps, sendRagMessage));
}
