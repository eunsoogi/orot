import { prepareLiveRagConversationEntry } from './prepareLiveRagConversationEntry';
import { withScopedRagRequest } from './scopedRagRequest';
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
import { ragConversationFailure } from './ragConversationFailure';
import { createConversationRunRetention } from './conversationRunRetention';
import * as run from './conversationRunOptions';
import type { ConversationEntryContext } from './conversationIntent';
import { spokenPossibilityFollowup } from './conversationEntryLanes';
import { conversationExternalEvidence } from '../../conversationTools/conversationExternalEvidence';
import { captureOverviewDailyReportProtection } from '../../ragConversation/conversationToolProtection';
export function createRagConversationService(
  deps: RagConversationServiceDependencies,
) {
  const { registry } = deps;
  async function sendRagMessage(
    question: string,
    previousMessages: readonly RagConversationMessage[],
    parentSignal?: AbortSignal,
    observer?: import('../../ragConversation/service').RagConversationObserver,
    entry?: ConversationEntryContext,
  ): Promise<import('../../ragConversation/service').RagConversationOutcome> {
    return withScopedRagRequest(
      question,
      parentSignal,
      observer,
      entry,
      async ({ request, photo, signal, scopedRun }) => {
        const consent = background.consent(deps.consent, observer);
        const queryConsent = background.consent(deps.queryConsent, observer);
        let opening: ReturnType<typeof start> | undefined;
        let stage: 'selection' | 'data' | 'workflow' = 'data';
        try {
          const preparedEntry = await prepareLiveRagConversationEntry({
            deps,
            request,
            photo,
            signal,
            observer,
            entry,
            parentSignal,
            previousMessages,
            consent,
            onStage: value => {
              stage = value;
            },
            onOpening: value => {
              opening = value;
            },
          });
          if (preparedEntry.status === 'early') return preparedEntry.outcome;
          const {
            target,
            report,
            selected,
            selectedAi,
            opening: activeOpening,
            data,
            photoEvidence,
            prepared,
            preparedHistory,
          } = preparedEntry;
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
              {
                registry,
                tracker: prepared.researchInputs,
                external,
                signal,
                scopedRun,
              },
              () => ({
                history: currentHistory(),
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
            scopedRun,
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
          const { historySizing, history, historyIsCurrent, guardHistory } =
            await preparedHistory.forExecution(baseExecution);
          const currentHistory = historySizing?.current ?? (() => history);
          const retention = createConversationRunRetention({
            observer,
            registry,
            request,
            photo,
            selected,
            entry,
            history,
            currentHistory,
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
            currentHistory,
            remoteMemory: !searchPlan.literatureOnly && (entry ?? true),
          });
          if (mutation.missingTarget) return mutation.missingTarget;
          const main = overviewRunner(deps, selected, signal, {
            observer,
            entryContext: entry,
            parentSignal,
            enteredWithHistory: previousMessages.length > 0,
            hasHealthWindow:
              typeof data.resolveHealthContextWindow === 'function',
          });
          const outcome = await main(
            run.conversationRunRequest({
              continuation: searchPlan.continuation,
              onInitialSearchStatus: searchPlan.onInitialSearchStatus,
              question: request,
              photoEvidence,
              entryContext: entry,
              inputOrigin: observer?.inputOrigin,
              authoredCurrentRequest: spokenPossibilityFollowup(
                entry,
                observer,
              ),
              analysisSelection: selected,
              targetVisitEvidence: target.evidence,
              dailyReportEvidence: report?.items,
              history,
              currentHistory,
              historySizing,
              retention,
              rag: data.rag,
              search: searchPlan.eager,
              registry,
              workflow: {
                ...run.conversationRunWorkflow(
                  activeOpening.bindFinal?.(mutation.execution) ??
                    mutation.execution,
                  historyIsCurrent,
                  guardHistory,
                  searchPlan,
                ),
                initialSearch: searchPlan.initialSearch,
              },
            }),
            run.conversationRunInvocation(
              activeOpening.observeFinal?.(observer) ?? observer,
              Boolean(report || photo) || historyHasDurableContext(history),
              registry,
              { providerId: selected.provider.id, modelId: selected.modelId },
              run.modelCheckpointScope(signal, deps.consent, entry, photo),
            ),
          ).finally(() => {
            if (mutation.memorySaved() === 'not_saved')
              observer?.onAnswerMemorySaveFailed?.();
            activeOpening.finalize(mutation.disposeAnswerMemory)();
          });
          return await finish.finishConversationWorkflow({
            outcome: finish.answerMemoryOutcome(
              outcome,
              mutation.memorySaved(),
              mutation.keptMemory(),
            ),
            priorDialogueOmitted:
              currentHistory().noticeOmitted ?? currentHistory().omitted,
            observer,
            generated: bundle.generated,
            localRetrievalFailed: bundle.localRetrievalFailed,
            historyIsCurrent,
            evidenceRefusal: searchPlan.continuation?.evidenceRefusal,
            publicSearch: searchPlan.currentSearch,
            skipPublicSearchNotice: !request || searchPlan.skipNotice,
            retention,
            signal,
            reportIsCurrent: report?.isCurrent,
          });
        } catch (error) {
          return ragConversationFailure(error, signal, stage);
        } finally {
          opening?.dispose();
        }
      },
    );
  }
  return run.observeConversationReceiptTiming(isolate(deps, sendRagMessage));
}
