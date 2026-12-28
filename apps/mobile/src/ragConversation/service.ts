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
import type {
  ConversationGraphInvocation,
  ConversationWorkflowContinuation,
} from './conversationWorkflowContinuation';
import { providerDiagnostic } from '../providers/diagnostics';
import { conversationWorkflowOutcome } from './conversationWorkflowOutcome';
import { conversationReplyRules } from './conversationReplyLimit';
import type {
  EvidenceBatch,
  EvidenceItem,
  EvidenceReference,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { revalidateWithLocalDeletionGuard } from '../aiFeatures/integration/deletionAwareEvidence';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import type { createConversationDocumentRangeRecovery } from '../aiFeatures/integration/conversationDocumentRangeRecovery';
import type { EvidenceSourceReadResult } from '../aiFeatures/integration/evidenceSourceDocument';
import { liveTurnContext } from './conversationWorkflowContext';
import type { LocalE5RagService } from '../rag/localE5RagService';
import type {
  GroundedRagAnswer,
  RagConversationCurrentEvidence,
  RagConversationMessage,
} from './task';
import type { RagConversationOutcome } from './outcome';
import type { ConversationIntent } from '../aiFeatures/integration/conversationIntent';
import { bufferPossibilityStream } from './possibilityStreamBoundary';
import { validConversationPhotoRun } from './conversationPhotoRunValidation';
import { conversationA2UIEnvelopeProbe } from './conversationA2UIFinalDiagnostic';
export type {
  RagConversationFailureKind,
  RagConversationOutcome,
} from './outcome';
export type { RagConversationObserver } from './conversationObserver';
export interface RagConversationRunOptions {
  readonly continuation?: ConversationWorkflowContinuation;
  readonly onInitialSearchStatus?: (
    status: import('@orot/agent-runtime').MultiAgentCheckpointState['initialSearchStatus'],
  ) => void;
  readonly question: string;
  readonly entryIntent?: ConversationIntent;
  /** App-owned non-ordinary routes can deny optional structured presentation. */
  readonly suppressA2UIPresentation?: true;
  readonly authoredCurrentRequest?: boolean;
  readonly typedPossibilityReport?: boolean;
  readonly explicitPossibilityChoice?: boolean;
  readonly fixedOverviewPossibility?: boolean;
  /** Only the isolated app-owned source route sets this; not a model instruction. */
  readonly selectedSource?: true;
  readonly selectedFileEvidence?: readonly EvidenceItem[];
  readonly targetVisitEvidence?: EvidenceItem;
  readonly dailyReportEvidence?: readonly EvidenceItem[];
  /** Photo evidence and its explicit payload consent must arrive together. */
  readonly photoEvidence?: readonly EvidenceItem[];
  /** Dated observations of earlier Conversation photos for a routed report; never citable. */
  readonly conversationPhotoContext?: readonly string[];
  readonly previousMessages: readonly RagConversationMessage[];
  /** Locally revalidated prior turns; assistant text is dialogue context, not medical evidence. */
  readonly validatedPriorTurns?: readonly {
    question: string;
    answer: string;
  }[];
  readonly priorDialogueSummary?: string;
  readonly priorDialogueOmitted?: boolean;
  /** The prior dialogue was admitted by the route's own history budget (the
   * conversation context workflow). Serializers must not trim it again, so
   * the model receives what the omission notice describes. */
  readonly priorDialogueBudgeted?: boolean;
  /** The window the selected model declares. It alone sets how long an answer may be. */
  readonly contextWindowTokens?: number;
  readonly loadCurrentEvidence: (
    question: string,
    signal: AbortSignal,
  ) => Promise<RagConversationCurrentEvidence>;
  readonly rag: Pick<LocalE5RagService, 'search'>;
  /** Public search results are already retrieved and are not local embedding hits. */
  readonly publicEvidence?: EvidenceBatch;
  readonly resolveLocalEvidenceIdentity?: LocalEvidenceIdentityResolver;
  readonly proveCanonicalHealthPromptEvidence?: (item: EvidenceItem) => boolean;
  readonly documentRangeRecovery?: ReturnType<
    typeof createConversationDocumentRangeRecovery
  >;
  readonly proveCanonicalDocumentPromptEvidence?: (
    item: EvidenceItem,
  ) => boolean;
  readonly proveCanonicalMedicationSensorPromptEvidence?: (
    item: EvidenceItem,
  ) => boolean;
  readonly readHistoricalArtifact?: (
    reference: EvidenceReference,
    signal: AbortSignal,
  ) => Promise<EvidenceSourceReadResult>;
  readonly onValidatedEvidence?: (
    references: readonly EvidenceReference[],
  ) => void;
  readonly workflow: Omit<
    MultiAgentWorkflowOptions<GroundedRagAnswer>,
    'request' | 'context' | 'task' | 'initialEvidence'
  >;
}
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
    const conversationTask = bindCurrentConversationTask(options);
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
        ...conversationReplyRules(context, options.contextWindowTokens),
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
