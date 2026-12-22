import { providerProcessingLocation } from '@orot/model-runtime';
import { blocksTemplateForUrgency } from './urgentTemplateGate';
import {
  DEFAULT_MULTI_AGENT_BUDGET,
  generateConversationTemplatePrelude,
} from '@orot/agent-runtime';
import { forLiveConversation } from '../providers/liveConversation';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { RagConversationObserver } from './conversationObserver';
import { requestsArtifactContinuation } from './artifactContinuation';
import { isRagConversationAvailabilityQuestion } from './availabilityIntent';
import { conversationReceiptSelection } from '../aiFeatures/integration/conversationReceiptSelection';
import { evidenceConsentScope } from '../aiFeatures/integration/evidenceConsentScope';
import { operationRunId } from '../aiFeatures/integration/featureRunIdentity';
import { createLinkedAbortController } from '../aiFeatures/integration/linkedAbortController';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';

/**
 * Replace the optional opening for live authored input with exact routing ownership.
 */
export async function proposeConversationTemplate(input: {
  question: string;
  signal: AbortSignal;
  observer?: RagConversationObserver;
  select: () => Promise<SelectedAiResolution>;
  consent: ExecutionConsentPort;
  healthPatternPlanIds?: readonly string[];
  healthPatternWeeks?: 2 | 4 | 8;
}) {
  const { question, signal, observer } = input;
  const admission = observer?.modelTemplateAdmission;
  const owner = observer?.templateProposalOwner;
  const voice = observer?.expectedVoiceSelection;
  const voiceHandoff =
    admission?.releasedVoiceReport === true &&
    observer?.inputOrigin === 'shortcut' &&
    voice !== undefined &&
    voice.providerId === owner?.providerId &&
    voice.modelId === owner?.modelId;
  if (
    !admission ||
    !observer ||
    (observer.inputOrigin !== 'composer' && !voiceHandoff) ||
    observer.photoInput ||
    !observer.retentionRequestId ||
    !owner?.current() ||
    owner.savesOnly ||
    !observer.onTaskStreamEvent ||
    signal.aborted ||
    !admission.current() ||
    blocksTemplateForUrgency(question) ||
    isRagConversationAvailabilityQuestion(question) ||
    (observer.artifactContinuation && requestsArtifactContinuation(question))
  )
    return;
  const authority = owner.routing ?? owner;
  const relatedRoute = () =>
    admission.current() || admission.retainedRouteCurrent?.() === true;
  const linked = createLinkedAbortController(signal);
  const prelude = {
    combinedOpening: false,
    localActionOnly: false,
    spent: false,
  };
  // A prepared sentence may only enter a review for the same selected transport.
  let openingRecipient:
    { recipient: string; remoteProcessing: boolean } | undefined;
  let ownerChanged = false;
  let unwatch: (() => void) | undefined;
  let stopWaiting: (() => void) | undefined;
  try {
    const current = () =>
      !linked.controller.signal.aborted &&
      relatedRoute() &&
      authority.current();
    unwatch = authority.watch(() => {
      ownerChanged = true;
      linked.controller.abort();
    });
    const retired = new Promise<undefined>(resolve => {
      const stop = () => resolve(undefined);
      linked.controller.signal.addEventListener('abort', stop, { once: true });
      stopWaiting = () =>
        linked.controller.signal.removeEventListener('abort', stop);
      if (linked.controller.signal.aborted) stop();
    });
    const propose = async () => {
      if (!current()) return;
      const live = await input.select();
      if (
        live.status === 'ready' &&
        (live.provider.id !== owner.providerId ||
          live.modelId !== owner.modelId)
      ) {
        if (!linked.controller.signal.aborted) ownerChanged = true;
        return;
      }
      const selected = conversationReceiptSelection(live, {
        expectedConversationModel: {
          providerId: owner.providerId,
          modelId: owner.modelId,
          isCurrent: current,
          isDurablyCurrent: async () => {
            const stillOwned =
              current() &&
              (await authority.recheck(linked.controller.signal)) &&
              current();
            if (!stillOwned && !linked.controller.signal.aborted)
              ownerChanged = true;
            return stillOwned;
          },
        },
        // Count only actual provider entry after the durable owner recheck.
        // A refused preflight cannot suppress the ordinary reviewed opening.
        onProviderExecution: () => {
          prelude.spent = true;
          prelude.localActionOnly =
            !prelude.combinedOpening &&
            live.status === 'ready' &&
            !live.remoteProcessing &&
            providerProcessingLocation(live.provider.capabilities) ===
              'on-device';
          return undefined;
        },
      });
      if (
        selected.status !== 'ready' ||
        !selected.provider.capabilities.toolCalling ||
        !current()
      )
        return;
      prelude.combinedOpening =
        !voiceHandoff &&
        !observer.suppressContextualOpening &&
        !observer.selectedRecordingTranscript &&
        !observer.selectedMaterial &&
        !observer.protectedLocalInput;
      if (prelude.combinedOpening)
        openingRecipient = {
          recipient: selected.recipient,
          remoteProcessing: selected.remoteProcessing,
        };
      const request: Parameters<typeof generateConversationTemplatePrelude>[0] =
        {
          provider: forLiveConversation(
            selected.provider,
            observer.retentionSession,
            { aside: true },
          ),
          execution: {
            operationRunId: operationRunId(),
            providerId: selected.provider.id,
            modelId: selected.modelId,
            recipient: selected.recipient,
            remoteProcessing: selected.remoteProcessing,
            consentScope: evidenceConsentScope({
              purpose: 'record_conversation',
              generatedArtifacts: false,
              external: false,
              publicWeb: false,
            }),
            allowedScope: { sourceKinds: [] },
            budget: {
              ...DEFAULT_MULTI_AGENT_BUDGET,
              maxModelCalls: 1,
            },
          },
          consent: input.consent,
          request: question,
          ...(observer.inputOrigin === 'composer' && !voiceHandoff
            ? {
                healthPatternPlanIds: input.healthPatternPlanIds,
                healthPatternWeeks: input.healthPatternWeeks,
              }
            : {}),
          ...(admission.visitFollowup
            ? { priorTemplate: 'visit-questions' }
            : {}),
          signal: linked.controller.signal,
        };
      const result = await generateConversationTemplatePrelude(
        request,
        prelude.combinedOpening,
      );
      if (!result || !current()) return;
      const verified = await authority.recheck(linked.controller.signal);
      if (current() && !verified) ownerChanged = true;
      if (current() && verified) return result;
    };
    // Follow the owned request and selected transport. A fixed routing deadline
    // could commit ordinary chat before a valid template choice arrived.
    const result = await Promise.race([propose(), retired]);
    return {
      intent: current() ? result?.intent : undefined,
      ...(prelude.combinedOpening &&
        prelude.spent && {
          combinedOpening: true,
          openingRecipient,
          unreviewedOpening: current() ? result?.unreviewedOpening : undefined,
        }),
      spent: prelude.spent,
      // An urgent turn keeps no opening, also not a separately generated one.
      ...(prelude.localActionOnly && !result?.urgent
        ? { localActionOnly: true }
        : {}),
      ...(ownerChanged || !authority.current() ? { ownerChanged: true } : {}),
    };
  } catch {
    return {
      spent: prelude.spent,
      ...(prelude.localActionOnly ? { localActionOnly: true } : {}),
      intent: undefined,
      ...(prelude.combinedOpening &&
        prelude.spent && { combinedOpening: true, openingRecipient }),
      ...(ownerChanged || !authority.current() ? { ownerChanged: true } : {}),
    };
  } finally {
    stopWaiting?.();
    unwatch?.();
    // End the proposal-only authorization/cancellation lifetime. This tool
    // is advice only; no result is ever sent back to the provider.
    linked.controller.abort();
    linked.dispose();
  }
}
