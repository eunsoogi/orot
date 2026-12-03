import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { conversationReceiptSelection } from './conversationReceiptSelection';
import type { RagConversationObserver } from '../../ragConversation/service';
import { AiProviderSelectionError, type requireSelectedAi } from './provider';
import { withProviderStage } from '../../providers/diagnostics';

/** Fence the actual model selected by the sender against pre-capture consent. */
export function voiceSelectionMatches(
  observer: RagConversationObserver | undefined,
  selected: ReturnType<typeof requireSelectedAi>,
): boolean {
  const expected = observer?.expectedVoiceSelection;
  return (
    !expected ||
    (selected.provider.id === expected.providerId &&
      selected.modelId === expected.modelId)
  );
}

/** Resolve the live selection and reject a changed voice consent binding. */
export async function resolveConversationSelection(
  observer: RagConversationObserver | undefined,
  resolve: () => Promise<ReturnType<typeof requireSelectedAi>>,
) {
  const ready = await withProviderStage('rag', 'selection', resolve);
  const owner = observer?.expectedConversationModel?.isDurablyCurrent;
  if (owner && !(await owner()))
    throw new AiProviderSelectionError('selection-required');
  const selected = conversationReceiptSelection(ready, observer);
  if (
    observer?.protectedLocalInput &&
    (selected.provider.id !== APPLE_PROVIDER_ID || selected.remoteProcessing)
  )
    return null;
  return voiceSelectionMatches(observer, selected) ? selected : null;
}

/** The existing text and photo limits apply equally to spoken transcripts. */
export function validConversationInput(
  question: string,
  photo: RagConversationObserver['photoInput'],
): boolean {
  return Boolean(
    (question ||
      photo?.submitted.ocr?.sections.some(section => section.text.trim())) &&
    question.length <= 1000,
  );
}

/** Cancellation wins when a target lookup reports a failure after its signal aborts. */
export function conversationTargetFailure(
  signal: AbortSignal,
  failure: NonNullable<
    Awaited<
      ReturnType<
        typeof import('./conversationEntryTargets').resolveConversationTargets
      >
    >['failure']
  >,
) {
  return {
    status: 'failure' as const,
    kind: signal.aborted ? ('cancelled' as const) : failure,
  };
}
