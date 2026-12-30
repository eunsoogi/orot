import { withRoutedPossibilityBudget } from './routedPossibilityBudget';
import { selectedAppleReportContext } from './selectedAppleReportContext';
import { ownsCanonicalDocumentPromptEvidence } from './canonicalDocumentPromptEvidence';
import { ownsCanonicalMedicationSensorPromptEvidence } from './canonicalMedicationSensorPromptEvidence';
import { ownsCanonicalHealthPromptEvidence } from './healthContextEvidence';
export { conversationRetentionHistoryOptions } from './freshConversationDialogue';
import {
  readProviderDiagnosticsBridge,
  providerDiagnostic,
} from '../../providers/diagnostics';
import type { Stage } from '../../providers/diagnosticTypes';
import { conversationModelDiagnostics } from '../../providers/conversationModelDiagnostics';
import type { ConversationEntryContext } from './conversationIntent';
import type { RagConversationMessage } from '../../ragConversation/task';
import type { LanguageModelProvider } from '@orot/model-runtime';
import type {
  ExecutionConsentPort,
  MultiAgentBudget,
} from '@orot/agent-runtime';
import { isKnownModelCheckpointScope } from './conversationModelCheckpointScope';
export { modelCheckpointScope } from './conversationModelCheckpointScope';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { DefaultPublicSearchResult } from './defaultPublicSearch';
import { budgetAfterPublicSearch } from './defaultPublicSearch';
import { guardHistory } from './conversationHistoryProviderGuard';
import { conversationStreamObservers } from './conversationStreamObservers';
import type * as Rag from '../../ragConversation/service';
import * as dialogue from './freshConversationDialogue';
import type { createConversationRetentionBridge } from './conversationRetentionBridge';
import { emptyConversationSnapshot } from './conversationEntryTargets';
/** Preserve source fences and the actual preflight budget for this invocation. */
export function conversationRunWorkflow<
  T extends {
    provider: LanguageModelProvider;
    execution: { budget: MultiAgentBudget };
  },
>(
  execution: T,
  current: () => Promise<boolean>,
  hasHistory: boolean,
  search: { eager: DefaultPublicSearchResult; chargeEagerSearch: boolean },
) {
  return {
    ...guardHistory(execution, current, hasHistory),
    execution: {
      ...execution.execution,
      budget: budgetAfterPublicSearch(
        execution.execution.budget,
        search.eager,
        search.chargeEagerSearch,
      ),
    },
  };
}
export function conversationRunInvocation(
  observer: RagConversationObserver | undefined,
  retained: boolean,
  registry: LocalEvidenceReferenceRegistry,
  selection: { providerId: string; modelId: string },
  scope:
    | AbortSignal
    | {
        signal: AbortSignal;
        settingsConsent?: ExecutionConsentPort;
        /** A typed report shows its own progress instead of an opening. */
        showsOpening?: boolean;
      },
) {
  const {
    signal,
    settingsConsent,
    showsOpening = Boolean(settingsConsent),
  } = 'signal' in scope
    ? scope
    : { signal: scope, settingsConsent: undefined, showsOpening: false };
  const onApprovalWait = observer?.onApprovalWait;
  const checkpointOnly = isKnownModelCheckpointScope(
    settingsConsent,
    observer,
    retained,
  );
  return {
    onApprovalWait,
    onModelApprovalWait:
      checkpointOnly && onApprovalWait
        ? (waiting: boolean) => {
            onApprovalWait(waiting, 'checkpoint-only');
            return 'checkpoint-only' as const;
          }
        : undefined,
    onProgress: observer?.onProgress,
    onToolEvent: observer?.onToolEvent,
    backgroundStatusForLease: observer?.backgroundStatusForLease,
    onReviewedInitialToolOpening:
      showsOpening && !observer?.photoInput
        ? observer?.onReviewedOpening
        : undefined,
    ...conversationStreamObservers(observer, retained, registry, selection),
    signal,
  };
}
export function conversationRunRequest(input: {
  readonly continuation?: Rag.RagConversationRunOptions['continuation'];
  readonly onInitialSearchStatus?: Rag.RagConversationRunOptions['onInitialSearchStatus'];
  readonly question: string;
  readonly photoEvidence?: Rag.RagConversationRunOptions['photoEvidence'];
  readonly entryContext?: ConversationEntryContext;
  readonly analysisSelection?: Parameters<typeof selectedAppleReportContext>[0];
  readonly authoredCurrentRequest?: boolean;
  readonly inputOrigin?: 'composer' | 'shortcut';
  readonly targetVisitEvidence?: Rag.RagConversationRunOptions['targetVisitEvidence'];
  readonly dailyReportEvidence?: Rag.RagConversationRunOptions['dailyReportEvidence'];
  readonly history: Parameters<typeof dialogue.admittedDialogueSummary>[0];
  readonly currentHistory?: () => import('./freshConversationDialogue').FreshConversationHistory;
  readonly historySizing?: Rag.RagConversationRunOptions['historySizing'];
  readonly retention: ReturnType<typeof createConversationRetentionBridge>;
  readonly rag: Rag.RagConversationRunOptions['rag'];
  readonly search: DefaultPublicSearchResult;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly workflow: Rag.RagConversationRunOptions['workflow'];
}): Rag.RagConversationRunOptions {
  return withRoutedPossibilityBudget(
    {
      continuation: input.continuation,
      onInitialSearchStatus: input.onInitialSearchStatus,
      question: input.question,
      ...(input.photoEvidence ? { photoEvidence: input.photoEvidence } : {}),
      entryIntent: input.entryContext?.intent,
      authoredCurrentRequest:
        input.inputOrigin === 'composer' || input.authoredCurrentRequest,
      explicitPossibilityChoice:
        input.inputOrigin === 'shortcut' &&
        input.entryContext?.intent === 'possibilities' &&
        input.entryContext.entryKey !== 'restored',
      typedPossibilityReport: input.entryContext?.typedPossibilityReport,
      fixedOverviewPossibility:
        input.entryContext?.directOverviewPossibilityRequest,
      targetVisitEvidence: input.targetVisitEvidence,
      dailyReportEvidence: input.dailyReportEvidence,
      historySizing: input.historySizing,
      previousMessages: input.history.messages,
      validatedPriorTurns: input.history.priorTurns,
      ...dialogue.admittedDialogueSummary(input.history),
      priorDialogueOmitted: input.history.omitted,
      onValidatedEvidence: references =>
        input.retention.onValidatedEvidence([
          ...references,
          ...(input.currentHistory?.() ?? input.history).sources,
          ...(input.dailyReportEvidence ?? []),
        ]),
      loadCurrentEvidence: emptyConversationSnapshot,
      rag: input.rag,
      ...(input.search.status === 'success'
        ? { publicEvidence: input.search.batch }
        : {}),
      proveCanonicalHealthPromptEvidence: item =>
        ownsCanonicalHealthPromptEvidence(input.registry, item),
      documentRangeRecovery: input.retention.documentRangeRecovery,
      proveCanonicalDocumentPromptEvidence: item =>
        ownsCanonicalDocumentPromptEvidence(input.registry, item),
      proveCanonicalMedicationSensorPromptEvidence: item =>
        ownsCanonicalMedicationSensorPromptEvidence(input.registry, item),
      resolveLocalEvidenceIdentity: reference =>
        input.registry.resolve(reference),
      readHistoricalArtifact: (reference, signal) =>
        input.registry.readSource(reference, signal),
      workflow: dialogue.withSessionContext(input.workflow, input.history),
      contextWindowTokens: input.analysisSelection?.option?.contextWindowTokens,
    },
    input.analysisSelection?.option,
    input.analysisSelection &&
      selectedAppleReportContext(input.analysisSelection),
  );
}
export const cancelled = { status: 'failure', kind: 'cancelled' } as const;
type RagSend = (
  question: string,
  previous: readonly RagConversationMessage[],
  signal?: AbortSignal,
  observer?: RagConversationObserver,
  entry?: ConversationEntryContext,
) => Promise<Rag.RagConversationOutcome>;
function receiptDiagnosticsEnabled() {
  return readProviderDiagnosticsBridge() !== undefined;
}
type ReceiptStage = Extract<Stage, `conversation_receipt_${string}`>;
/** Native timestamps on fixed stage labels are for isolated, opt-in attempts.
 * No turn identifiers, payloads, or provider content enter the log. A
 * response-start marker precedes callback forwarding; it is not a UI receipt
 * or proof of a second provider start after an opening. */
function observeReceiptStage(
  stage: ReceiptStage,
  outcome: 'started' | 'completed' | 'failed',
) {
  try {
    providerDiagnostic('rag', stage, outcome);
  } catch {}
}
export function observeConversationReceiptTiming(send: RagSend): RagSend {
  if (!receiptDiagnosticsEnabled()) return send;
  return async (question, previous, signal, observer, entry) => {
    const onProviderReceipt = observer?.onProviderReceipt;
    observeReceiptStage('conversation_receipt_attempt', 'started');
    try {
      return await send(
        question,
        previous,
        signal,
        onProviderReceipt
          ? {
              ...observer,
              onProviderReceipt(receipt) {
                observeReceiptStage(
                  receipt === 'accepted'
                    ? 'conversation_receipt_accepted'
                    : 'conversation_receipt_response_started',
                  'completed',
                );
                onProviderReceipt(receipt);
              },
            }
          : observer,
        entry,
      );
    } finally {
      // Completed means the attempt settled, even on decline, Stop, or failure.
      observeReceiptStage('conversation_receipt_attempt', 'completed');
    }
  };
}
/** Track only the final runner; opening has its own spans, and a return is not a receipt. */
export function observeConversationMain(
  run: typeof import('../../ragConversation/service').runRagConversationTurn,
): typeof run {
  if (!receiptDiagnosticsEnabled()) return run;
  return async (options, invocation) => {
    observeReceiptStage('conversation_receipt_main', 'started');
    try {
      const outcome = await run(
        {
          ...options,
          workflow: {
            ...options.workflow,
            onModelStage: conversationModelDiagnostics(
              options.workflow.onModelStage,
            ),
          },
        },
        invocation,
      );
      observeReceiptStage('conversation_receipt_main', 'completed');
      return outcome;
    } catch (error) {
      observeReceiptStage('conversation_receipt_main', 'failed');
      throw error;
    }
  };
}
