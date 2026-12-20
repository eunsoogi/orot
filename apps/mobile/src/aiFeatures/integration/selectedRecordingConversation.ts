import { attachLocalFileCitation } from '../../ragConversation/ephemeralLocalFileCitations';
import { unsupportedSelectedSource } from '../../ragConversation/confirmSelectedSource';
import { selectedSourceRetention } from './selectedSourceRetention';
import {
  selectedMaterialTool,
  selectedMaterialCurrent,
} from './selectedMaterialTool';
import {
  recordingSelectionRecipient,
  sameRecordingRecipient,
} from './recordingSelectionRecipient';
import type { HoldRecordingTime } from './selectedRecordingTimestampProof';
import { isolateSelectedRecordingTurnWith } from './selectedRecordingReply';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { privateEvidenceRagForTurn } from './privateEvidenceRag';
import { currentRecordingProtection } from '../../ragConversation/conversationRecordingPickerPage';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { emptyConversationSnapshot } from './conversationEntryTargets';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import { resolveSelectedAttachmentProvider } from './selectedAttachmentProvider';
import { createSelectedRecordingTranscriptTool } from '../../conversationTools/selectedRecordingTranscriptTool';
import {
  conversationRunInvocation,
  observeConversationMain,
} from './conversationRunOptions';
import { finishSelectedSource } from './finishSelectedSource';
import {
  selectedLocalFileEvidence,
  selectedLocalFileTool,
} from './selectedLocalFileTool';
import { executionOptions } from './featureServiceExecution';
import { operationRunId } from './featureRunIdentity';

export type SelectedRecordingPorts = Pick<
  RagConversationServiceDependencies,
  'selectedAi' | 'loadLocalData' | 'ragRunner' | 'createOperationRunId'
>;

/** An attachment authorizes only its live evidence scope, not other saved records or external search. */
async function runSelectedRecordingConversation(
  input: SelectedRecordingPorts & {
    question: string;
    submittedQuestion?: string;
    observer: RagConversationObserver;
    attachment: NonNullable<
      RagConversationObserver[
        | 'selectedRecordingTranscript'
        | 'selectedMaterial'
        | 'selectedLocalFile']
    >;
    consent: RagConversationServiceDependencies['consent'];
    signal: AbortSignal;
    holdTimestamp?: HoldRecordingTime;
    recipient?: import('../../ragConversation/conversationRecordingClarification').RecordingRecipient;
  },
): ReturnType<RagConversationServiceDependencies['ragRunner']> {
  const { signal, observer, attachment, question } = input;
  const file = 'sections' in attachment ? attachment : undefined;
  // A remote timestamp reply needs revocation through the final database await.
  if (
    input.recipient?.remoteProcessing &&
    (!input.consent.isAuthorizationCurrent ||
      !input.consent.subscribeAuthorizationInvalidation)
  )
    return { status: 'failure', kind: 'consent_required' };
  const registry = new LocalEvidenceReferenceRegistry();
  const current = () =>
    !signal.aborted &&
    attachment.isCurrent() &&
    observer.expectedConversationModel?.isCurrent?.() !== false;
  const protectedCurrent = async () => {
    const witness = await input.holdTimestamp?.();
    try {
      return (
        current() &&
        (await (file?.protectedCurrent ?? currentRecordingProtection)()) &&
        current() &&
        (!input.holdTimestamp || witness?.current() === true)
      );
    } finally {
      witness?.dispose();
    }
  };
  const failure = () => ({
    status: 'failure' as const,
    kind: signal.aborted ? ('cancelled' as const) : ('stale_evidence' as const),
  });
  if (!(await protectedCurrent())) return failure();
  let verifyParent: (() => Promise<boolean>) | undefined;
  const selected = await resolveSelectedAttachmentProvider({
    observer,
    file,
    current,
    selectedAi: input.selectedAi,
    holdTimestamp: input.holdTimestamp,
    needsConfirmation: Boolean(attachment.confirm),
    verifyParent: async () => !verifyParent || (await verifyParent()),
  });
  if (!(await protectedCurrent())) return failure();
  if (
    !selected ||
    // The picked revision adds an asynchronous read at the same boundary
    // as timestamp replies. Remote consent must remain revocable through it.
    (attachment.holdRevision &&
      selected.remoteProcessing &&
      (!input.consent.isAuthorizationCurrent ||
        !input.consent.subscribeAuthorizationInvalidation)) ||
    (input.recipient &&
      !sameRecordingRecipient(
        input.recipient,
        recordingSelectionRecipient(selected),
      ))
  )
    return { status: 'failure', kind: 'consent_required' };
  if (attachment.confirm) {
    if (
      !selected.provider.capabilities.toolCalling ||
      !selected.recipient.trim() ||
      !selected.modelId.trim()
    ) {
      unsupportedSelectedSource();
      return { status: 'unavailable' };
    }
    observer.onExecutionState?.('decision');
    if (
      !(await attachment.confirm(
        recordingSelectionRecipient(selected),
        signal,
      )) ||
      !(await protectedCurrent())
    )
      return { status: 'failure', kind: 'consent_required' };
  }
  const local = await input.loadLocalData();
  const data = {
    ...local,
    rag: privateEvidenceRagForTurn(local.rag, registry),
  };
  if (!(await protectedCurrent())) return failure();
  if ('read' in attachment)
    verifyParent = () =>
      selectedMaterialCurrent(data, attachment, protectedCurrent, signal);
  const tools = [
    'read' in attachment
      ? selectedMaterialTool(data, registry, attachment, protectedCurrent)
      : 'sections' in attachment
        ? selectedLocalFileTool(registry, attachment, protectedCurrent)
        : createSelectedRecordingTranscriptTool(
            data,
            registry,
            attachment,
            protectedCurrent,
          ),
  ];
  const options = executionOptions({
    consentPurpose: 'record_conversation',
    selected,
    consent: input.consent,
    operationRunId: input.createOperationRunId?.() ?? operationRunId(),
    registry,
    tools,
  });
  const { retention, getArchived } = selectedSourceRetention(
    input,
    selected,
    registry,
    protectedCurrent,
  );
  // Do not plumb retained prompts, generic retrieval, speculative replies, cold
  // state, generated-record actions, or a model-facing historical reader here.
  const outcome = await observeConversationMain(input.ragRunner)(
    {
      question,
      previousMessages: [],
      suppressA2UIPresentation: true,
      loadCurrentEvidence: emptyConversationSnapshot,
      ...(file
        ? {
            selectedFileEvidence: await selectedLocalFileEvidence(
              registry,
              file,
              protectedCurrent,
              signal,
            ),
          }
        : {}),
      rag: data.rag,
      resolveLocalEvidenceIdentity: reference => registry.resolve(reference),
      ...('read' in attachment
        ? {
            readHistoricalArtifact: (reference, demand) =>
              registry.readSource(reference, demand),
          }
        : {}),
      onValidatedEvidence: references =>
        retention.onValidatedEvidence(references),
      workflow: {
        ...options,
        execution: {
          ...options.execution,
          allowedScope: { sourceKinds: [tools[0]!.sourceKind] },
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
  if (!(await protectedCurrent())) return failure();
  const finished = await finishSelectedSource(
    outcome,
    signal,
    retention,
    protectedCurrent,
    getArchived,
  );
  if (
    file &&
    finished.status === 'answer' &&
    outcome.status === 'answer' &&
    (await protectedCurrent())
  )
    attachLocalFileCitation({
      outcome: finished,
      references: outcome.citations,
      registry,
      file,
      model: selected.onDeviceSelectionWitness,
    });
  return finished;
}

export type SelectedRecordingRunner = typeof runSelectedRecordingConversation;

export const isolateSelectedRecordingTurn =
  isolateSelectedRecordingTurnWith.bind(
    undefined,
    runSelectedRecordingConversation,
  );
