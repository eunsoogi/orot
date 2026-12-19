import { deliverReviewedOpening } from './deliverReviewedOpening';
import { guardPreparedOpeningOwner } from './guardPreparedOpeningOwner';
import { readPreparedTemplateOpening } from './readPreparedTemplateOpening';
import {
  approvedAuthoredContextualOpening,
  type AuthoredContextualOpeningProof,
} from '../../ragConversation/contextualOpeningApproval';
import {
  reportOpening,
  type OpeningDiagnosticAttribution,
} from './openingObservation';
import { evidenceConsentScope } from './evidenceConsentScope';
import {
  DEFAULT_MULTI_AGENT_BUDGET,
  generateContextualInitialReply,
} from '@orot/agent-runtime';
import type {
  ExecutionConsentPort,
  MultiAgentExecutionIdentity,
} from '@orot/agent-runtime';
import type { RagConversationObserver } from '../../ragConversation/service';
import { validateInitialConversationResponse } from '../../ragConversation/initialResponse';
import type { SelectedAiResolution } from './provider';
import { operationRunId } from './featureRunIdentity';
import { selectedAppleReportContext } from './selectedAppleReportContext';

/** Start only at a new live send boundary, never cold workflow restoration. The owning
 * observer fences Stop/newer requests; reviewed opening text is never saved as an answer. */
export function startContextualConversationOpening(input: {
  selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  request: string;
  observer?: RagConversationObserver;
  consent: ExecutionConsentPort;
  consentScope: MultiAgentExecutionIdentity['consentScope'];
  allowedScope?: MultiAgentExecutionIdentity['allowedScope'];
  signal: AbortSignal;
  isCurrent?: () => boolean;
  isEvidenceCurrent?: () => Promise<boolean>;
  diagnosticFeature?: OpeningDiagnosticAttribution;
  reportOutput?: true;
  allowA2UIPresentation?: boolean;
  authoredContext?: AuthoredContextualOpeningProof;
  onPreparedReviewDispatch?: () => void;
}) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  input.signal.addEventListener('abort', stop, { once: true });
  if (input.signal.aborted) stop();
  const id = operationRunId();
  let releasePrepared: (() => void) | undefined;
  const done = (async () => {
    // Keep photo-specific consent and urgent-response latency unchanged.
    if (
      !input.observer?.onTaskStreamEvent ||
      input.observer.photoInput ||
      input.observer.suppressContextualOpening ||
      !validateInitialConversationResponse('살펴볼게요.', input.request)
    ) {
      reportOpening('opening_delivery', 'unavailable', input.diagnosticFeature);
      return;
    }
    let presentation: 'card' | undefined;
    let deliverBy = 0;
    // Typed report previews keep their own independently authorized generation.
    const prepared = input.reportOutput
      ? undefined
      : readPreparedTemplateOpening(
          input.selected,
          input.observer,
          input.allowA2UIPresentation === true,
        );
    if (prepared === false) return;
    const guarded = prepared
      ? guardPreparedOpeningOwner(
          input.selected.provider,
          prepared.owner,
          controller,
        )
      : undefined;
    releasePrepared = guarded?.dispose;
    const text = await generateContextualInitialReply({
      ...(prepared && {
        preparedOpening: prepared.source,
        onPreparedReviewDispatch: input.onPreparedReviewDispatch,
      }),
      onApprovedProcessingBudget(value) {
        deliverBy = Date.now() + (value ?? 10_000);
      },
      ...(input.allowA2UIPresentation && input.observer.onReviewedOpening
        ? {
            onApprovedPresentation: (layout: 'card') => {
              presentation = layout;
            },
          }
        : {}),
      onObservation: (stage, outcome) =>
        reportOpening(stage, outcome, input.diagnosticFeature),
      provider: guarded?.provider ?? input.selected.provider,
      ...(input.reportOutput === true
        ? {
            reportOutput: true,
            nativeReportContext: selectedAppleReportContext(input.selected),
          }
        : {}),
      execution: {
        operationRunId: id,
        providerId: input.selected.provider.id,
        modelId: input.selected.modelId,
        recipient: input.selected.recipient,
        remoteProcessing: input.selected.remoteProcessing,
        consentScope: input.consentScope,
        allowedScope: input.allowedScope ?? {
          sourceKinds: ['personal_record', 'reviewed_memory'],
        },
        budget: DEFAULT_MULTI_AGENT_BUDGET,
      },
      consent: input.consent,
      request: input.request,
      signal: controller.signal,
      validate: validateInitialConversationResponse,
      isCurrent: input.isEvidenceCurrent,
    });
    const openingCurrent =
      !prepared || (await prepared.source.isCurrent(controller.signal));
    if (
      text &&
      openingCurrent &&
      !controller.signal.aborted &&
      (input.isCurrent?.() ?? true)
    ) {
      const opening = { callId: id, text };
      const deliver = input.observer.onReviewedOpening;
      if (deliver) {
        const display = {
          ...opening,
          ...(presentation ? { presentation } : {}),
        };
        // This producer passes only the current authored input into the
        // prompt-only runner and its independent review. Neither app history nor
        // evidence/tools enter these payloads. The provider is not provenance.
        const approved = input.authoredContext
          ? approvedAuthoredContextualOpening(display, input.authoredContext)
          : display;
        const outcome = await deliverReviewedOpening(
          controller,
          deliverBy - Date.now(),
          () => deliver(approved, controller.signal),
        );
        reportOpening('opening_delivery', outcome, input.diagnosticFeature);
      } else {
        input.observer.onTaskStreamEvent({
          type: 'initial_response',
          ...opening,
        });
        reportOpening('opening_delivery', 'completed', input.diagnosticFeature);
      }
    } else if (text) {
      reportOpening(
        'opening_delivery',
        controller.signal.aborted ? 'cancelled' : 'stale_evidence',
        input.diagnosticFeature,
      );
    }
  })()
    .catch(() =>
      reportOpening('opening_delivery', 'failed', input.diagnosticFeature),
    )
    .finally(() => releasePrepared?.());
  return {
    done,
    dispose() {
      stop();
      input.signal.removeEventListener('abort', stop);
    },
  };
}

/** Ordinary text sends retain the existing record-conversation disclosure. */
export function startRagConversationOpening(
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
  request: string,
  observer: RagConversationObserver | undefined,
  consent: ExecutionConsentPort,
  signal: AbortSignal,
  isEvidenceCurrent?: () => Promise<boolean>,
  allowA2UIPresentation = false,
  ordinaryComposer = false,
  reportOutput?: true,
  onPreparedReviewDispatch?: () => void,
) {
  const requestId = observer?.retentionRequestId;
  const lease = observer?.retentionSession;
  const expected = observer?.expectedConversationModel;
  const authoredContext =
    ordinaryComposer &&
    observer?.inputOrigin === 'composer' &&
    requestId &&
    lease &&
    !observer.photoInput &&
    !observer.selectedRecordingTranscript &&
    !observer.expectedVoiceSelection &&
    !observer.protectedLocalInput &&
    !isEvidenceCurrent
      ? {
          input: request,
          requestId,
          sessionId: lease.id,
          sessionVersion: lease.version,
          current: () =>
            !signal.aborted &&
            (!expected ||
              (expected.providerId === selected.selection.providerId &&
                expected.modelId === selected.selection.modelId &&
                expected.isCurrent?.() !== false)),
        }
      : undefined;
  return startContextualConversationOpening({
    selected,
    request,
    observer,
    consent,
    signal,
    isEvidenceCurrent,
    allowA2UIPresentation,
    authoredContext,
    ...(reportOutput ? { reportOutput } : {}),
    onPreparedReviewDispatch,
    consentScope: evidenceConsentScope({
      purpose: 'record_conversation',
      generatedArtifacts: false,
      external: false,
      publicWeb: false,
    }),
  });
}
