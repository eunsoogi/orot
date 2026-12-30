import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { captureConversationSources } from './captureConversationSources';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';

/** Draft prose that builds on retained turns waits for its complete answer. */
export function conversationStreamObservers(
  observer: RagConversationObserver | undefined,
  hasRetainedInputs: boolean,
  registry: LocalEvidenceReferenceRegistry,
  selection: { readonly providerId: string; readonly modelId: string },
) {
  const requiresVerifiedBody =
    apiKeyProviderDescriptor(selection.providerId) !== undefined;
  return {
    // Keep unverified prose out of the session model, where cancel and steering
    // can otherwise archive it. Reviewed openings and neutral layout have their own gates.
    onTaskStreamEvent:
      hasRetainedInputs || requiresVerifiedBody
        ? (
            event: Parameters<
              NonNullable<RagConversationObserver['onTaskStreamEvent']>
            >[0],
          ) => {
            if (
              event.type === 'initial_response' ||
              event.type === 'steering_availability' ||
              event.type === 'layout_skeleton' ||
              (!hasRetainedInputs &&
                (event.type === 'started' || event.type === 'steering_applied'))
            )
              observer?.onTaskStreamEvent?.(event);
          }
        : observer?.onTaskStreamEvent,
    beforeTaskStream:
      !observer?.beforeTaskStream &&
      (hasRetainedInputs ||
        !(observer?.onPreviewBoundary && observer.onPreviewPrepared))
        ? undefined
        : async (
            input: Parameters<
              NonNullable<RagConversationObserver['beforeTaskStream']>
            >[0],
            signal: AbortSignal,
          ) => {
            await observer?.beforeTaskStream?.(input, signal);
            if (hasRetainedInputs) return;
            if (!observer?.onPreviewBoundary || !observer.onPreviewPrepared)
              return;
            const boundary = await observer.onPreviewBoundary();
            // Multimodal, tool and external inputs are not kept with a draft.
            if (
              input.request.messages.some(
                message =>
                  (message.role !== 'system' && message.role !== 'user') ||
                  typeof message.content !== 'string',
              ) ||
              input.evidence.items.some(
                item =>
                  item.sourceKind !== 'personal_record' &&
                  item.sourceKind !== 'reviewed_memory',
              )
            )
              return;
            const references = input.evidence.items.map(
              ({
                sourceKind,
                sourceId,
                sourceRevision,
                evidenceId,
                evidenceRevision,
                locator,
                effectiveTime,
                unit,
                reviewState,
              }) => ({
                sourceKind,
                sourceId,
                sourceRevision,
                evidenceId,
                evidenceRevision,
                locator,
                effectiveTime,
                ...(unit === undefined ? {} : { unit }),
                reviewState,
              }),
            );
            const captured = captureConversationSources(references, registry);
            if (signal.aborted)
              throw new Error('Conversation preview was cancelled.');
            await observer.onPreviewPrepared(boundary, {
              ...selection,
              sources: captured.sources,
            });
          },
    beforeTaskInputChange: observer?.beforeTaskInputChange,
  };
}
