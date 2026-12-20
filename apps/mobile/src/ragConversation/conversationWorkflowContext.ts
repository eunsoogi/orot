import { conversationIntentRequests } from '../aiFeatures/integration/conversationIntent';
import { parsePossibilityConversationReport } from './conversationReportTemplate';
import { requestsRoutedPossibilityReport } from './structuredPossibilityReport';
import type { JsonValue } from '@orot/model-runtime';
import type { RagConversationRunOptions } from './service';
import { boundedProviderHistory } from './conversationHistoryPayload';

/** Keep validated prior dialogue distinct from ordinary, bounded provider history. */
export function conversationWorkflowContext(
  options: RagConversationRunOptions,
): JsonValue {
  const history = boundedProviderHistory(options.previousMessages);
  const execution = options.workflow?.execution;
  const providerWindow =
    options.workflow?.provider?.capabilities.contextWindowTokens ?? 4096;
  const repeatAnalysis =
    options.entryIntent === 'possibilities' &&
    options.explicitPossibilityChoice === true &&
    !options.authoredCurrentRequest &&
    !options.photoEvidence?.length &&
    !options.publicEvidence &&
    !options.workflow?.initialSearch &&
    !options.targetVisitEvidence &&
    !options.dailyReportEvidence?.length &&
    options.question === conversationIntentRequests.possibilities &&
    execution?.remoteProcessing === false &&
    execution.budget.contextProfile === 'analysis_8k' &&
    execution.budget.contextWindowTokens === 4096 &&
    Number.isSafeInteger(providerWindow) &&
    Math.min(providerWindow, execution.budget.contextWindowTokens) === 4096 &&
    !!execution.allowedScope &&
    !execution.allowedScope.sourceIds?.length;
  // A fresh fixed Analyze command reads current sources; a previous generated
  // report is not input to that analysis. Keep all protected lineage and
  // previous user text, and never alter follow-up or typed request history.
  const priorDialogue = repeatAnalysis
    ? options.validatedPriorTurns?.filter(
        turn =>
          turn.question !== options.question ||
          !parsePossibilityConversationReport(turn.answer),
      )
    : options.validatedPriorTurns;
  if (
    !options.entryIntent &&
    !options.suppressA2UIPresentation &&
    !options.photoEvidence?.length &&
    !priorDialogue?.length &&
    !options.priorDialogueSummary &&
    !options.priorDialogueOmitted
  )
    return history as unknown as JsonValue;
  return {
    history,
    ...(options.suppressA2UIPresentation
      ? { suppressA2UIPresentation: true }
      : {}),
    ...(options.photoEvidence?.length ? { photoAttachment: true } : {}),
    ...(options.entryIntent ? { intent: options.entryIntent } : {}),
    ...(options.entryIntent && options.authoredCurrentRequest
      ? { authoredCurrentRequest: true }
      : {}),
    ...(options.entryIntent === 'possibilities' &&
    options.authoredCurrentRequest &&
    options.typedPossibilityReport &&
    !options.photoEvidence?.length
      ? { typedPossibilityReport: true }
      : {}),
    ...(options.entryIntent === 'possibilities' &&
    options.explicitPossibilityChoice &&
    !options.photoEvidence?.length
      ? { explicitPossibilityChoice: true }
      : {}),
    // Earlier photos only support a report; a new photo turn never gets them.
    ...(options.entryIntent === 'possibilities' &&
    options.conversationPhotoContext?.length &&
    !options.photoEvidence?.length
      ? { conversationPhotoContext: [...options.conversationPhotoContext] }
      : {}),
    ...(priorDialogue?.length ? { priorDialogue } : {}),
    ...(options.priorDialogueSummary
      ? { priorDialogueSummary: options.priorDialogueSummary }
      : {}),
    ...(options.priorDialogueOmitted ? { priorDialogueOmitted: true } : {}),
    // Local marker only; the task projection never sends it to the model.
    ...(options.priorDialogueBudgeted ? { priorDialogueBudgeted: true } : {}),
    ...(options.targetVisitEvidence
      ? { targetEvidenceId: options.targetVisitEvidence.evidenceId }
      : {}),
  } as unknown as JsonValue;
}

/** Invocation-only policy stays out of the model messages and saved identity. */
export function liveTurnContext(options: RagConversationRunOptions) {
  const { workflow } = options;
  // Every route that declares lookup-answer limits qualifies. Consent and the
  // selected recipient are still checked before each call, including the retry.
  const chat =
    (options.entryIntent ?? 'conversation') === 'conversation' &&
    !workflow.photoInput;
  const context = conversationWorkflowContext(options);
  return {
    context,
    scope: requestsRoutedPossibilityReport({ context })
      ? ('owned-possibility' as const)
      : ('routed' as const),
    watchLookupAnswer:
      chat && workflow.provider?.capabilities.lookupAnswerWatchdog
        ? (true as const)
        : undefined,
  };
}
