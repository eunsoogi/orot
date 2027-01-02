import type {
  RagConversationObserver,
  RagConversationOutcome,
} from '../../ragConversation/service';
import * as background from './conversationBackgroundProvider';
import * as voiceSelection from './conversationVoiceSelection';

/** One admitted request owns its abort scope until its work ends. */
export async function withRagRequest(
  question: string,
  parentSignal: AbortSignal | undefined,
  observer: RagConversationObserver | undefined,
  work: (owner: {
    request: string;
    photo: RagConversationObserver['photoInput'];
    signal: AbortSignal;
  }) => Promise<RagConversationOutcome>,
): Promise<RagConversationOutcome> {
  const request = question.trim();
  const photo = observer?.photoInput;
  if (!voiceSelection.validConversationInput(request, photo))
    return { status: 'failure', kind: 'validation_failed' };
  const linked = background.scope(parentSignal, observer);
  try {
    return await work({ request, photo, signal: linked.controller.signal });
  } finally {
    linked.dispose();
  }
}
