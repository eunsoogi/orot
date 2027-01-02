import { attachLocalFileCitation } from '../../ragConversation/ephemeralLocalFileCitations';
import { unsupportedSelectedSource } from '../../ragConversation/selectedSourceNotices';
import { selectedSourceRetention } from './selectedSourceRetention';
import {
  selectedHealthRecordEvidence,
  selectedHealthRecordsFit,
} from './selectedHealthRecordEvidence';
import { selectedSourceTools } from './selectedSourceTools';
import {
  isolateSelectedRecordingTurnWith,
  type SelectedAttachment,
} from './isolateSelectedSourceTurn';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { privateEvidenceRagForTurn } from './privateEvidenceRag';
import { currentRecordingProtection } from '../../ragConversation/conversationRecordingPickerPage';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { emptyConversationSnapshot } from './conversationEntryTargets';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import { resolveSelectedAttachmentProvider } from './selectedAttachmentProvider';
import {
  conversationRunInvocation,
  observeConversationMain,
} from './conversationRunOptions';
import { finishSelectedSource } from './finishSelectedSource';
import { executionOptions } from './featureServiceExecution';
import type { EvidenceItem } from '@orot/agent-runtime';
import { operationRunId } from './featureRunIdentity';

export type SelectedRecordingPorts = Pick<
  RagConversationServiceDependencies,
  'selectedAi' | 'loadLocalData' | 'ragRunner' | 'createOperationRunId'
>;

/** An attachment authorizes only its live evidence scope, not other saved records or external search. */
async function runSelectedRecordingConversation(
  input: SelectedRecordingPorts & {
    question: string;
    observer: RagConversationObserver;
    attachment: SelectedAttachment;
    consent: RagConversationServiceDependencies['consent'];
    signal: AbortSignal;
  },
): ReturnType<RagConversationServiceDependencies['ragRunner']> {
  const { signal, observer, attachment, question } = input;
  const file = 'sections' in attachment ? attachment : undefined;
  const registry = new LocalEvidenceReferenceRegistry();
  const current = () =>
    !signal.aborted &&
    attachment.isCurrent() &&
    observer.expectedConversationModel?.isCurrent?.() !== false;
  // The device protection, the person's own Send and the selected model. A
  // change to the attached source itself does not end a running question.
  const protectedCurrent = async () =>
    current() &&
    (await (file?.protectedCurrent ?? currentRecordingProtection)()) &&
    current();
  const failure = () => ({
    status: 'failure' as const,
    kind: signal.aborted
      ? ('cancelled' as const)
      : ('retrieval_failed' as const),
  });
  if (!(await protectedCurrent())) return failure();
  const selected = await resolveSelectedAttachmentProvider({
    observer,
    file,
    current,
    selectedAi: input.selectedAi,
  });
  if (!(await protectedCurrent())) return failure();
  if (
    !selected ||
    // Remote consent must remain revocable until each request leaves.
    (!file &&
      selected.remoteProcessing &&
      (!input.consent.isAuthorizationCurrent ||
        !input.consent.subscribeAuthorizationInvalidation))
  )
    return { status: 'failure', kind: 'consent_required' };
  // Choosing the source is the decision to use it, so nothing is asked here. For
  // an external model the stored consent decides when the request is sent.
  let health: readonly EvidenceItem[] | undefined;
  if (!file) {
    if (
      !selected.provider.capabilities.toolCalling ||
      !selected.recipient.trim() ||
      !selected.modelId.trim()
    ) {
      unsupportedSelectedSource();
      return { status: 'unavailable' };
    }
    if ('records' in attachment) {
      health = await selectedHealthRecordEvidence(
        await input.loadLocalData(),
        registry,
        attachment,
        protectedCurrent,
        signal,
      );
      if (!selectedHealthRecordsFit(health))
        // The current composer owns the existing size notice and draft recovery.
        return { status: 'failure', kind: 'selected_health_records_too_large' };
    }
  }
  const local = await input.loadLocalData();
  const data = {
    ...local,
    rag: privateEvidenceRagForTurn(local.rag, registry),
  };
  if (!(await protectedCurrent())) return failure();
  const { tools, declaredResultTools, sourceKind, evidence } =
    await selectedSourceTools({
      attachment,
      selected,
      data,
      registry,
      protectedCurrent,
      question,
      signal,
      prepared: health,
    });
  const options = executionOptions({
    consentPurpose: 'record_conversation',
    selected,
    consent: input.consent,
    operationRunId: input.createOperationRunId?.() ?? operationRunId(),
    registry,
    wereDeleted: data.wereDeleted,
    tools,
    declaredResultTools,
  });
  const { retention, getArchived } = selectedSourceRetention(
    input,
    selected,
    registry,
  );
  // Do not plumb retained prompts, generic retrieval, speculative replies, cold
  // state, generated-record actions, or a model-facing historical reader here.
  const outcome = await observeConversationMain(input.ragRunner)(
    {
      question,
      previousMessages: [],
      suppressA2UIPresentation: true,
      selectedSource: true,
      loadCurrentEvidence: emptyConversationSnapshot,
      ...(evidence ? { selectedFileEvidence: evidence } : {}),
      rag: data.rag,
      resolveLocalEvidenceIdentity: reference => registry.resolve(reference),
      onValidatedEvidence: references =>
        retention.onValidatedEvidence(references),
      contextWindowTokens: selected.option?.contextWindowTokens,
      workflow: {
        ...options,
        execution: {
          ...options.execution,
          allowedScope: { sourceKinds: [sourceKind] },
        },
      },
    },
    conversationRunInvocation(
      // Tool lifecycle is visible, but transient source aliases are not
      // publishable or capturable by the app-wide tool-event registry.
      { ...observer, onToolEvent: undefined },
      true,
      registry,
      {
        providerId: selected.provider.id,
        modelId: selected.modelId,
      },
      signal,
    ),
  );
  const finished = await finishSelectedSource(
    outcome,
    signal,
    retention,
    getArchived,
  );
  if (file && finished.status === 'answer' && outcome.status === 'answer') {
    // The source keeps only what it can show. The original ends with its question.
    attachLocalFileCitation({
      outcome: finished,
      references: outcome.citations,
      registry,
      file: { ...file, original: undefined },
    });
  }
  return finished;
}

export type SelectedRecordingRunner = typeof runSelectedRecordingConversation;

export const isolateSelectedRecordingTurn =
  isolateSelectedRecordingTurnWith.bind(
    undefined,
    runSelectedRecordingConversation,
  );
