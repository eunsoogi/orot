import { unsupportedSelectedSource } from '../../ragConversation/confirmSelectedSource';
import { selectedSourceRetention } from './selectedSourceRetention';
import {
  selectedMaterialTool,
  selectedMaterialCurrent,
} from './selectedMaterialTool';
import { isOnDeviceAppDataProvider } from '../../agent/execution/appDataModelAllowlist';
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
import { resolveConversationSelection } from './conversationVoiceSelection';
import { guardSelectedRecordingProvider } from './selectedRecordingProvider';
import { createSelectedRecordingTranscriptTool } from '../../conversationTools/selectedRecordingTranscriptTool';
import {
  conversationRunInvocation,
  observeConversationMain,
} from './conversationRunOptions';
import { finishRagConversation } from './finishRagConversation';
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
        'selectedRecordingTranscript' | 'selectedMaterial']
    >;
    consent: RagConversationServiceDependencies['consent'];
    signal: AbortSignal;
    holdTimestamp?: HoldRecordingTime;
    recipient?: import('../../ragConversation/conversationRecordingClarification').RecordingRecipient;
  },
): ReturnType<RagConversationServiceDependencies['ragRunner']> {
  const { signal, observer, attachment, question } = input;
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
        (await currentRecordingProtection()) &&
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
  const selected = await resolveConversationSelection(observer, async () => {
    const resolved = await input.selectedAi();
    const provider = guardSelectedRecordingProvider(
      resolved.provider,
      currentRecordingProtection,
      () =>
        current() &&
        (!input.holdTimestamp ||
          !isOnDeviceAppDataProvider(resolved.provider.id) ||
          resolved.onDeviceSelectionWitness?.isCurrent() === true),
      attachment.confirm && input.holdTimestamp
        ? async () => {
            if (verifyParent && !(await verifyParent())) return;
            const latest = await input.selectedAi();
            if (
              !latest.provider.capabilities.toolCalling ||
              !sameRecordingRecipient(
                recordingSelectionRecipient(resolved),
                recordingSelectionRecipient(latest),
              ) ||
              !current()
            )
              return;
            return input.holdTimestamp?.();
          }
        : input.holdTimestamp,
    );
    return { ...resolved, provider, option: { ...resolved.option, provider } };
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
  const finished = await finishRagConversation({
    outcome,
    retention,
    signal,
    publicSearch: { status: 'unavailable' },
    continuation: false,
    skipPublicSearchNotice: true,
    reportIsCurrent: protectedCurrent,
  });
  const archived = getArchived();
  return finished.status === 'answer'
    ? {
        ...finished,
        citations: [],
        ...(archived ? { committedRecordingCitations: archived } : {}),
      }
    : finished;
}

export type SelectedRecordingRunner = typeof runSelectedRecordingConversation;

export const isolateSelectedRecordingTurn =
  isolateSelectedRecordingTurnWith.bind(
    undefined,
    runSelectedRecordingConversation,
  );
