import { toolWithNothingToActOn } from '../../conversationTools/declaredToolResults';
import { resolveStagedAnalysisCapabilities } from '@orot/model-runtime';
import {
  classifyLocalStagedAnalysisFailure,
  supportsLocalStagedAnalysisProvider,
} from '../../providers/localStagedAnalysisProvider';
import type {
  RagConversationObserver,
  runRagConversationTurn,
} from '../../ragConversation/service';
import { optInOverviewOwnedReadPossibility } from '../../ragConversation/routedPossibilityExperimentOwners';
import { bindOverviewConsultedHealthRead } from '../../ragConversation/overviewConsultedHealthRead';
import { isProvenEmptyPastHistoryAction } from './pastHistoryActionCandidates';
import { analysisInputOwner } from './analysisInputOwner';
import { guardConversationHistoryProvider } from './conversationHistoryProviderGuard';
import {
  conversationIntentRequests,
  type ConversationEntryContext,
} from './conversationIntent';
import {
  consumeOverviewPossibilityShortcut,
  isOverviewConsultedSelection,
} from './overviewConsultedPossibilityOwner';
export { ownOverviewPossibilityShortcut } from './overviewConsultedPossibilityOwner';
import { overviewConsultedReadDenialObserver } from '../../ragConversation/overviewConsultedReadDiagnostics';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import { observeConversationMain } from './conversationRunOptions';
import { routedDiseaseConversationPhotos } from './routedDiseaseConversationPhotos';
import type { requireSelectedAi } from './provider';

type Run = typeof runRagConversationTurn;
type Selected = ReturnType<typeof requireSelectedAi>;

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
    enteredWithHistory: boolean;
    hasHealthWindow: boolean;
  },
): Run {
  const { observer, entryContext, parentSignal } = input;
  return routedDiseaseConversationPhotos(
    observeConversationMain(
      !input.hasHealthWindow
        ? deps.ragRunner
        : bindOverviewConsultedPossibility(
            deps.ragRunner,
            selected,
            entryContext,
            parentSignal,
            observer,
            input.enteredWithHistory,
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
  enteredWithHistory: boolean,
): Run {
  const receipt = consumeOverviewPossibilityShortcut(
    entry,
    signal,
    observer,
    enteredWithHistory,
  );
  if (!receipt) return run;
  const owner = analysisInputOwner(selected);
  return async (options, invocation) => {
    const { workflow } = options;
    const { provider, execution } = workflow;
    const { budget } = execution;
    const witness = selected.onDeviceSelectionWitness;
    const capabilities = resolveStagedAnalysisCapabilities(
      provider,
      budget.contextWindowTokens,
    );
    const ownerCapabilities = resolveStagedAnalysisCapabilities(
      owner.selected.provider,
    );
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
      !isOverviewConsultedSelection(selected) ||
      execution.providerId !== selected.provider.id ||
      execution.modelId !== selected.modelId ||
      provider.capabilities !== selected.provider.capabilities ||
      !supportsLocalStagedAnalysisProvider(provider, selected.provider.id) ||
      capabilities.declaredWindowTokens !== 8192 ||
      capabilities.tokenCounter === undefined ||
      capabilities.tokenCounter !== ownerCapabilities.tokenCounter ||
      budget.contextProfile !== 'analysis_8k' ||
      budget.contextWindowTokens !== 8192 ||
      budget.nativeContextAdmission !== true ||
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
          witness?.isCurrent() === false ||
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
    // Only this live fixed request can translate its own terminal native zero.
    // Consume the marker before the workflow intentionally drops provider details.
    let nativeWindowUnready = false;
    const result = await run(
      optInOverviewOwnedReadPossibility({
        ...options,
        workflow: {
          ...workflow,
          tools,
          onNativeToolDenial: overviewConsultedReadDenialObserver(workflow),
          // A proven empty action still answers a call: nothing to act on.
          ...(workflow.actions?.length
            ? {
                actions: [],
                declaredResultTools: [
                  ...(workflow.declaredResultTools ?? []),
                  ...workflow.actions.flatMap(
                    action => toolWithNothingToActOn(action) ?? [],
                  ),
                ],
              }
            : {}),
          provider: guardConversationHistoryProvider(
            provider,
            confirm,
            error => {
              nativeWindowUnready =
                current() &&
                classifyLocalStagedAnalysisFailure(error) ===
                  'context-not-ready';
            },
          ),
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
    if (!current()) return { status: 'failure', kind: 'cancelled' };
    return nativeWindowUnready &&
      result.status === 'failure' &&
      result.kind === 'provider_context_limit'
      ? { status: 'failure', kind: 'apple_model_not_ready' }
      : result;
  };
}
