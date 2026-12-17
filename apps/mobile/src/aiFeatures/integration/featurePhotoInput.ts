import {
  OPENAI_RESPONSES_PROVIDER_ID,
  OPENAI_RESPONSES_RECIPIENT,
} from '../../providers/openAiResponses/openAiResponsesIdentity';
import { imageInputPort } from '../../providers/imageInputPort';
import {
  conversationModelPhotoInput,
  type ConversationPhotoInput,
  type ConversationPhotoSendInput,
} from './conversationModelPhotoInput';
import { sendPhotosThroughModel } from './photoModelSend';
import type { SelectedAiResolution } from './provider';

/**
 * Resolves photo input for app features (meal menu lookup) on the exact selected
 * provider, model, OS and transport. Remote account ports (ChatGPT Plan and registered
 * API-key vendors) keep the established conversation eligibility unchanged. Platform
 * ports (Apple on-device, Apple Private Cloud Compute) are asked at runtime whether
 * the exact SDK model on this OS advertises vision:
 * - `unsupported` means the model cannot see photos;
 * - `unavailable` means the model could, but the route is not usable right now
 *   (older iOS, Apple Intelligence off, PCC not provisioned, native bridge missing).
 *
 * The saved privacy boundary must match the port destination, so an on-device choice
 * never resolves to a remote route and nothing switches providers by itself.
 */
export async function resolveFeaturePhotoInput(
  selected: SelectedAiResolution,
): Promise<ConversationPhotoInput> {
  const remote = conversationModelPhotoInput(selected);
  if (remote.status !== 'unsupported' || selected.status !== 'ready')
    return remote;
  const { provider, modelId, option, selection } = selected;
  if (provider.id === OPENAI_RESPONSES_PROVIDER_ID) {
    const { isMenuResponsesOption } =
      require('../../providers/openAiResponses/openAiResponsesMenuAdapter') as typeof import('../../providers/openAiResponses/openAiResponsesMenuAdapter');
    if (
      selected.recipient !== OPENAI_RESPONSES_RECIPIENT ||
      !isMenuResponsesOption(option)
    )
      return remote;
  }
  const resolved = imageInputPort(provider, selected.recipient);
  // Account ports already answered through the conversation rules above.
  if (!resolved || resolved.recipient !== undefined) return remote;
  const { port } = resolved;
  const local = port.destination === 'on-device';
  const boundary = local
    ? !selected.remoteProcessing && option.privacyBoundary === 'on-device'
    : selected.remoteProcessing &&
      option.privacyBoundary === 'selected-context-remote';
  if (
    !boundary ||
    port.model !== modelId ||
    selection.providerId !== provider.id ||
    selection.modelId !== modelId ||
    option.provider !== provider ||
    option.modelId !== modelId ||
    !option.displayName.trim()
  )
    return remote;
  if (option.availability.status !== 'available')
    return { status: 'unavailable' };
  const support = port.support
    ? await port.support().catch(() => 'unavailable' as const)
    : 'supported';
  if (support === 'model-unsupported') return { status: 'unsupported' };
  if (support !== 'supported') return { status: 'unavailable' };
  return Object.freeze({
    status: 'supported' as const,
    providerId: provider.id,
    modelId,
    recipient: selected.recipient,
    providerName: provider.displayName,
    modelName: option.displayName,
    destination: port.destination,
    send: (input: ConversationPhotoSendInput) =>
      sendPhotosThroughModel(port, input),
  });
}
