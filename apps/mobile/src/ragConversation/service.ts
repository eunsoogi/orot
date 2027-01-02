import { measuredConversationContext } from './conversationMeasuredContext';
import { resolveStagedAnalysisCapabilities } from '@orot/model-runtime';
import { reportOutputLengthProvider } from '../providers/reportOutputLengthProvider';
import { guidedReadOptions } from './guidedLookupTask';
import {
  freshRoutedPossibilityVersion,
  routedStagedNativeVersion,
  routedStagedNarrowVersion,
} from './compactRoutedPossibilityPrompt';
import { withRoutedPossibilityReportTask } from './routedPossibilityReportTask';
import { withOptionalEvidenceRecovery } from './optionalEvidenceRecovery';
import { usesClosedPossibilityScout } from './routedPossibilityVersions';
import { bindCurrentConversationTask } from './currentConversationTask';
import { withCanonicalHealthPromptWitness } from '../providers/canonicalHealthPromptWitness';
import { armPossibilityAttempt } from '../conversationTools/possibilityOriginalReceipt';
import { requestsRoutedPossibilityReport } from './structuredPossibilityReport';
import { conversationRunFailure } from './conversationRunFailure';
import { conversationInitialEvidence } from './conversationInitialEvidence';
import { runContinuableConversationWorkflow } from './conversationWorkflowContinuation';
import type { ConversationGraphInvocation } from './conversationWorkflowContinuation';
import { providerDiagnostic } from '../providers/diagnostics';
import { conversationWorkflowOutcome } from './conversationWorkflowOutcome';
import { conversationReplyRules } from './conversationReplyRules';
import { revalidateWithLocalDeletionGuard } from '../aiFeatures/integration/deletionAwareEvidence';
import { liveTurnContext } from './conversationWorkflowContext';
import type { RagConversationOutcome } from './outcome';
import { bufferPossibilityStream } from './possibilityStreamBoundary';
import { validConversationPhotoRun } from './conversationPhotoRunValidation';
import { conversationA2UIEnvelopeProbe } from './conversationA2UIFinalDiagnostic';
export type {
  RagConversationFailureKind,
  RagConversationOutcome,
} from './outcome';
export type { RagConversationObserver } from './conversationObserver';
import type { RagConversationRunOptions } from './conversationRunOptionTypes';
export type { RagConversationRunOptions } from './conversationRunOptionTypes';
export async function runRagConversationTurn(
  options: RagConversationRunOptions,
  invocation: ConversationGraphInvocation = {},
): Promise<RagConversationOutcome> {
  const question = options.question.trim();
  const validPhoto = validConversationPhotoRun(options);
  if (
    (!question && !validPhoto) ||
    question.length > 1000 ||
    Boolean(options.photoEvidence) !== Boolean(validPhoto) ||
    Boolean(options.workflow.photoInput) !== Boolean(validPhoto)
  )
    return { status: 'failure', kind: 'validation_failed' };
  let stage: 'data' | 'workflow' = 'data';
  try {
    providerDiagnostic('rag', 'data', 'started');
    const initialEvidence = await conversationInitialEvidence(
      options,
      question,
      invocation.signal,
    );
    providerDiagnostic('rag', 'data', 'completed');
    stage = 'workflow';
    providerDiagnostic('rag', 'workflow', 'started');
    const { context, lookupAnswer, scope } = liveTurnContext(options);
    const possibilityAttempt =
      !validPhoto && requestsRoutedPossibilityReport({ context })
        ? armPossibilityAttempt(context, question)
        : undefined;
    const { execution, provider, actions } = options.workflow;
    const reportAttempt = Boolean(possibilityAttempt);
    const analysisBudget =
      options.entryIntent === 'possibilities' ? execution.budget : undefined;
    const selectedWindow = analysisBudget?.contextWindowTokens;
    const capabilities = resolveStagedAnalysisCapabilities(
      provider,
      selectedWindow,
    );
    const stagedVersion =
      !validPhoto &&
      !!options.proveCanonicalHealthPromptEvidence &&
      analysisBudget?.contextProfile === 'analysis_8k' &&
      selectedWindow !== undefined &&
      capabilities.toolCalling &&
      capabilities.declaredWindowTokens === selectedWindow &&
      !actions?.length
        ? selectedWindow === 4096
          ? routedStagedNarrowVersion
          : selectedWindow === 8192 &&
              analysisBudget.nativeContextAdmission === true
            ? routedStagedNativeVersion
            : undefined
        : undefined;
    const conversationTask = bindCurrentConversationTask(
      options,
      initialEvidence,
    );
    const recovery =
      stagedVersion === routedStagedNarrowVersion
        ? options.documentRangeRecovery
        : undefined;
    const reportTask = analysisBudget
      ? withOptionalEvidenceRecovery(
          withRoutedPossibilityReportTask(
            conversationTask,
            { context },
            analysisBudget,
            freshRoutedPossibilityVersion(stagedVersion, options, true),
            stagedVersion && options.proveCanonicalHealthPromptEvidence,
            options.proveCanonicalDocumentPromptEvidence,
            options.proveCanonicalMedicationSensorPromptEvidence,
            options.resolveLocalEvidenceIdentity,
          ),
          { request: question, context },
        )
      : conversationTask;
    const result = await runContinuableConversationWorkflow(
      {
        ...options.workflow,
        provider: reportOutputLengthProvider(provider, reportAttempt, scope),
        lookupAnswer,
        ...conversationReplyRules(context),
        conversationWindowTokens: options.contextWindowTokens,
        ...(options.historySizing
          ? {
              conversationHistorySizing: measuredConversationContext(
                options,
                options.historySizing,
              ),
            }
          : {}),
        ...(recovery
          ? { tools: recovery.tools(options.workflow.tools) }
          : guidedReadOptions(
              usesClosedPossibilityScout(reportTask.taskVersion)
                ? reportTask
                : conversationTask,
              options.workflow,
            )),
        onCoverageDiagnostic: code => {
          try {
            options.workflow.onCoverageDiagnostic?.(code);
          } catch {
            /* Observer isolation. */
          }
          providerDiagnostic('rag', 'validation', code);
        },
        decodedPropertyProbe: conversationA2UIEnvelopeProbe(
          options.workflow,
          context,
        ),
        request: question,
        context,
        task: withCanonicalHealthPromptWitness(
          recovery?.task(reportTask) ?? reportTask,
          options.proveCanonicalHealthPromptEvidence,
        ),
        initialEvidence,
        revalidateEvidence: (references, signal) =>
          revalidateWithLocalDeletionGuard(
            references,
            signal,
            options.workflow.revalidateEvidence,
            options.resolveLocalEvidenceIdentity,
          ),
      },
      bufferPossibilityStream(options.entryIntent, invocation),
      options.continuation,
      invocation.backgroundStatusForLease,
    );
    const outcome = await conversationWorkflowOutcome(
      result,
      options,
      invocation.signal,
      possibilityAttempt,
    );
    if (outcome.status === 'answer' && result.status === 'result')
      recovery?.finish(result.checkpoint.evidenceReferences, invocation.signal);
    return outcome;
  } catch (error) {
    return conversationRunFailure(error, invocation.signal, stage);
  }
}
