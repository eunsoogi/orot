import { ImageInputChatModel, imageAnalysisMessage } from '@orot/agent-runtime';
import {
  captureDirectPhotoGroup,
  type ImageInputFailure,
  type ImageInputPort,
  type ProviderError,
} from '@orot/model-runtime';
import type {
  ConversationPhotoFailure,
  ConversationPhotoReply,
  ConversationPhotoSendInput,
} from './conversationModelPhotoInput';

/** Maps provider errors to the few outcomes a photo feature can explain. */
export function conversationPhotoFailure(
  error: ProviderError | undefined,
): ConversationPhotoFailure {
  if (!error) return 'unavailable';
  if (error.connectivity === 'offline') return 'offline';
  switch (error.code) {
    case 'authentication_required':
    case 'credential_unavailable':
      return 'auth';
    case 'rate_limited':
      return 'quota';
    case 'safety_refusal':
      return 'refused';
    default:
      return 'unavailable';
  }
}

/** A positively typed context refusal is distinct evidence, not a new generic
 * photo recovery category. An offline result keeps its existing precedence. */
export function photoContextRefusal(error: ProviderError | undefined): boolean {
  return error?.code === 'context_limit' && error.connectivity !== 'offline';
}

/**
 * Sends a feature's photos through the shared LangChain image model, whatever the
 * adapter behind `port`. The photos travel as standard multimodal content blocks
 * and the adapter samples `isCurrent` again right before its transport starts, so a
 * cancellation, selection, account or consent change stops the send. There is no
 * retry and no fallback to another provider or destination.
 */
export async function sendPhotosThroughModel(
  port: ImageInputPort,
  input: ConversationPhotoSendInput,
  beforeNativeStart?: () => boolean,
): Promise<ConversationPhotoReply> {
  const { signal, isCurrent } = input;
  const current = () => {
    try {
      return !signal.aborted && isCurrent();
    } catch {
      return false;
    }
  };
  const photos = captureDirectPhotoGroup(input.jpegBase64s);
  if (!current()) return { status: 'cancelled' };
  if (
    !photos ||
    input.prompt.length > 4000 ||
    (input.responseFormat && !port.structuredOutput)
  )
    return { status: 'failed', reason: 'unavailable' };
  let failure: ImageInputFailure | undefined;
  try {
    const model = new ImageInputChatModel(port, {
      isCurrent: current,
      ...(input.responseFormat ? { responseFormat: input.responseFormat } : {}),
      beforeNativeStart,
      onFailure: error => {
        failure = error;
      },
    });
    const reply = await model.invoke(
      [imageAnalysisMessage(input.prompt, photos)],
      { signal },
    );
    if (!current()) return { status: 'cancelled' };
    const text = typeof reply.content === 'string' ? reply.content : '';
    if (text) return { status: 'text', text };
  } catch {
    if (!current()) return { status: 'cancelled' };
  }
  return {
    status: 'failed',
    reason: conversationPhotoFailure(failure),
    ...(photoContextRefusal(failure)
      ? { providerErrorCode: 'context_limit' as const }
      : {}),
    ...(failure?.answered ? { answered: true as const } : {}),
  };
}
