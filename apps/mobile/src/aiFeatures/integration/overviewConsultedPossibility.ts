import { nativeContextTokenCounter } from '@orot/model-runtime';
import { supportsLocalStagedAnalysisProvider } from '../../providers/localStagedAnalysisProvider';
import { isOnDeviceAnalysisSelection } from '../../agent/execution/appDataModelAllowlist';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import type {
  RagConversationObserver,
  runRagConversationTurn,
} from '../../ragConversation/service';
import { optInOverviewOwnedReadPossibility } from '../../ragConversation/routedPossibilityExperimentOwners';
import { bindOverviewConsultedHealthRead } from '../../ragConversation/overviewConsultedHealthRead';
import { isProvenEmptyPastHistoryAction } from './pastHistoryActionCandidates';
import { analysisInputOwner } from './analysisInputOwner';
import { consultedPossibilityBuildEnabled } from './consultedPossibilityBuild';
import { guardConversationHistoryProvider } from './conversationHistoryProviderGuard';
import {
  conversationIntentRequests,
  type ConversationEntryContext,
} from './conversationIntent';
import { overviewConsultedReadDenialObserver } from '../../ragConversation/overviewConsultedReadDiagnostics';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import { observeConversationMain } from './conversationRunOptions';
import { routedDiseaseConversationPhotos } from './routedDiseaseConversationPhotos';
import type { requireSelectedAi } from './provider';

type Lease = Readonly<{ id: string; version: number }>;
type Run = typeof runRagConversationTurn;
type Send = ConversationScreenProps['onSend'];
type Selected = ReturnType<typeof requireSelectedAi>;

type Shortcut = {
  readonly signal: AbortSignal;
  readonly current: () => boolean;
  readonly requestId: NonNullable<
    RagConversationObserver['retentionRequestId']
  >;
  readonly lease: Lease;
};
const liveShortcuts = new WeakMap<ConversationEntryContext, Shortcut>();

function exactLease(lease: Lease, actual: Lease | undefined) {
  return actual?.id === lease.id && actual.version === lease.version;
}

/** The actual Overview tap lends one in-process receipt to its native sender,
 * not to generic conversation choices, typed text, or a reconstructed entry. */
export function ownOverviewPossibilityShortcut(
  send: Send,
  id: number,
  lease: Lease,
  current: () => boolean,
): Send {
  if (!consultedPossibilityBuildEnabled()) return send;
  return async (question, history, signal, observer, entry) => {
    if (
      entry?.intent !== 'possibilities' ||
      entry.directOverviewPossibilityRequest !== true ||
      entry.entryKey !== `conversation-choice:${id}` ||
      entry.typedPossibilityReport ||
      entry.reportRequest ||
      entry.dailyReport ||
      entry.appointmentId ||
      history.length ||
      !signal ||
      signal.aborted ||
      observer?.inputOrigin !== 'shortcut' ||
      !observer.retentionRequestId ||
      !exactLease(lease, observer.retentionSession) ||
      !current()
    )
      return send(question, history, signal, observer, entry);
    let retired = false;
    const receipt: Shortcut = {
      signal,
      requestId: observer.retentionRequestId,
      lease: { ...lease },
      current() {
        retired ||= signal.aborted || !current();
        return !retired;
      },
    };
    liveShortcuts.set(entry, receipt);
    try {
      return await send(question, history, signal, observer, entry);
    } finally {
      liveShortcuts.delete(entry);
    }
  };
}

/** Preserve normal photo and diagnostic wrapping; bind only inside both so
 * the runtime receives the exact live options object, never a copied receipt. */
export function overviewConsultedConversationRunner(
  deps: RagConversationServiceDependencies,
  selected: Selected,
  signal: AbortSignal,
  input: {
    observer?: RagConversationObserver;
    entryContext?: ConversationEntryContext;
    parentSignal?: AbortSignal;
    previousMessages: import('../../ragConversation/service').RagConversationRunOptions['previousMessages'];
    hasHealthWindow: boolean;
  },
): Run {
  const { observer, entryContext, parentSignal, previousMessages } = input;
  return routedDiseaseConversationPhotos(
    observeConversationMain(
      previousMessages.length || !input.hasHealthWindow
        ? deps.ragRunner
        : bindOverviewConsultedPossibility(
            deps.ragRunner,
            selected,
            entryContext,
            parentSignal,
            observer,
          ),
    ),
    selected,
    signal,
    undefined,
    deps.selectedAiForImages,
  );
}

/** The capture above changes neither action availability nor model/source grants. */
function bindOverviewConsultedPossibility(
  run: Run,
  selected: Selected,
  entry: ConversationEntryContext | undefined,
  signal: AbortSignal | undefined,
  observer: RagConversationObserver | undefined,
): Run {
  const receipt = entry && liveShortcuts.get(entry);
  if (
    !entry ||
    !receipt ||
    receipt.signal !== signal ||
    receipt.requestId !== observer?.retentionRequestId ||
    observer.inputOrigin !== 'shortcut' ||
    !exactLease(receipt.lease, observer.retentionSession) ||
    observer.photoInput ||
    observer.expectedVoiceSelection ||
    observer.selectedMaterial ||
    observer.selectedRecordingTranscript
  )
    return run;
  liveShortcuts.delete(entry);
  const owner = analysisInputOwner(selected);
  return async (options, invocation) => {
    const { workflow } = options;
    const { provider, execution } = workflow;
    const { budget } = execution;
    const witness = selected.onDeviceSelectionWitness;
    if (
      options.entryIntent !== 'possibilities' ||
      options.question !== conversationIntentRequests.possibilities ||
      options.fixedOverviewPossibility !== true ||
      options.explicitPossibilityChoice !== true ||
      options.authoredCurrentRequest ||
      options.typedPossibilityReport ||
      options.photoEvidence ||
      options.conversationPhotoContext?.length ||
      options.dailyReportEvidence ||
      options.publicEvidence ||
      workflow.initialSearch ||
      options.targetVisitEvidence ||
      options.previousMessages.length ||
      options.validatedPriorTurns?.length ||
      options.priorDialogueSummary ||
      options.priorDialogueOmitted ||
      workflow.photoInput ||
      !options.proveCanonicalHealthPromptEvidence ||
      !isOnDeviceAnalysisSelection(owner.selected) ||
      selected.option.provider !== selected.provider ||
      selected.option.availability.status !== 'available' ||
      selected.option.privacyBoundary !== 'on-device' ||
      selected.selection.providerId !== selected.provider.id ||
      selected.selection.modelId !== selected.modelId ||
      selected.option.modelId !== selected.modelId ||
      selected.option.nativeContextAdmission !== true ||
      selected.option.contextWindowTokens !== 8192 ||
      execution.remoteProcessing !== false ||
      execution.providerId !== selected.provider.id ||
      execution.modelId !== selected.modelId ||
      provider.capabilities !== selected.provider.capabilities ||
      !supportsLocalStagedAnalysisProvider(provider, selected.provider.id) ||
      (provider.capabilities.contextWindowTokens ?? Infinity) < 8192 ||
      nativeContextTokenCounter(provider) !==
        nativeContextTokenCounter(owner.selected.provider) ||
      budget.contextProfile !== 'analysis_8k' ||
      budget.contextWindowTokens !== 8192 ||
      budget.nativeContextAdmission !== true ||
      !witness ||
      !invocation?.signal
    )
      return run(options, invocation);
    // A staged report still cannot advertise writes. Only the existing binder
    // can prove its own empty action harmless to omit; valid/unknown stay legacy.
    if (
      workflow.actions?.some(action => !isProvenEmptyPastHistoryAction(action))
    )
      return run(options, invocation);
    const tools = bindOverviewConsultedHealthRead(workflow);
    if (!tools) return run(options, invocation);
    let retired = false;
    const current = () => {
      try {
        retired ||=
          invocation.signal?.aborted === true ||
          !receipt.current() ||
          !witness.isCurrent() ||
          !owner.current();
      } catch {
        retired = true;
      }
      return !retired;
    };
    const confirm = async () => {
      try {
        retired ||= !current() || !(await owner.confirm()) || !current();
      } catch {
        retired = true;
      }
      return !retired;
    };
    if (!(await confirm())) return { status: 'failure', kind: 'cancelled' };
    const result = await run(
      optInOverviewOwnedReadPossibility({
        ...options,
        workflow: {
          ...workflow,
          tools,
          onNativeToolDenial: overviewConsultedReadDenialObserver(workflow),
          ...(workflow.actions?.length ? { actions: [] } : {}),
          provider: guardConversationHistoryProvider(provider, confirm),
          revalidateEvidence: async (references, readSignal) =>
            (await confirm()) &&
            (!workflow.revalidateEvidence ||
              (await workflow.revalidateEvidence(references, readSignal))) &&
            current() &&
            !readSignal.aborted,
        },
      }),
      invocation,
    );
    return current() ? result : { status: 'failure', kind: 'cancelled' };
  };
}
