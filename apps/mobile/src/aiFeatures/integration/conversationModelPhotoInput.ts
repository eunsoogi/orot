import { isBoundedInlineJPEG } from '@orot/provider-openai';
import { canDiscloseDirectPhoto } from '../../agent/execution/directPhotoConsentScope';
import { apiPhotoPort } from '../../providers/apiKey/apiKeyMedia';
import { directPhotoPort } from '../../providers/directPhotoPort';
import { imageInputPort } from '../../providers/imageInputPort';
import { sendPhotosThroughModel } from './photoModelSend';
import type { SelectedAiResolution } from './provider';

/**
 * The one provider-neutral question features ask before sending a photo: "can the
 * selected conversation model receive photos?" Feature code (such as the meal menu
 * lookup) never branches on a provider name. Both supported ChatGPT plan models and
 * registered API-key photo ports join through `directPhotoPort`; provider-specific
 * checks stay inside this module so feature code stays uniform. Feature flows that
 * may also use Apple Intelligence routes resolve through `resolveFeaturePhotoInput`.
 *
 * Holding a `supported` value is not consent. Callers keep their own disclosed
 * consent scope and call `send` only after it is granted.
 */
export type ConversationPhotoFailure =
  'offline' | 'auth' | 'quota' | 'refused' | 'unavailable';

export type ConversationPhotoReply =
  | { readonly status: 'text'; readonly text: string }
  | { readonly status: 'failed'; readonly reason: ConversationPhotoFailure }
  | { readonly status: 'cancelled' };

export interface ConversationPhotoSendInput {
  /** One to three bounded inline JPEGs, already normalized and free of metadata. */
  readonly jpegBase64s: readonly string[];
  /** A fixed instruction; never personal records or earlier conversation. */
  readonly prompt: string;
  readonly signal: AbortSignal;
  /** Selection, account and owner fence, sampled up to the native start. */
  readonly isCurrent: () => boolean;
}

export type ConversationPhotoInput =
  | { readonly status: 'unselected' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'unsupported' }
  | {
      readonly status: 'supported';
      readonly providerId: string;
      readonly modelId: string;
      /** Disclosed recipient, such as "OpenAI의 ChatGPT". */
      readonly recipient: string;
      readonly providerName: string;
      readonly modelName: string;
      /** Absent means remote. `on-device` keeps photo bytes on this iPhone. */
      readonly destination?: 'on-device' | 'remote';
      send(input: ConversationPhotoSendInput): Promise<ConversationPhotoReply>;
    };

/** One inline photo accepted by every photo port: a JPEG of at most 2MB. */
export function isSendablePhotoJPEG(value: string): boolean {
  return isBoundedInlineJPEG(value);
}

export { conversationPhotoFailure } from './photoModelSend';

export function conversationModelPhotoInput(
  selected: SelectedAiResolution,
): ConversationPhotoInput {
  if (selected.status === 'selection-required') return { status: 'unselected' };
  if (selected.status !== 'ready') return { status: 'unavailable' };
  const { provider, modelId, option } = selected;
  const sender = directPhotoPort(provider);
  if (
    !selected.remoteProcessing ||
    selected.selection.providerId !== provider.id ||
    selected.selection.modelId !== modelId ||
    option.provider !== provider ||
    option.modelId !== modelId ||
    !canDiscloseDirectPhoto({
      provider,
      modelId,
      privacyBoundary: option.privacyBoundary,
    }) ||
    sender?.model !== modelId ||
    (apiPhotoPort(provider) !== undefined &&
      selected.recipient !== sender?.recipient) ||
    !option.displayName.trim()
  )
    return { status: 'unsupported' };
  const port = imageInputPort(provider)!;
  return Object.freeze({
    status: 'supported' as const,
    providerId: provider.id,
    modelId,
    recipient: selected.recipient,
    providerName: provider.displayName,
    modelName: option.displayName,
    /** Shared LangChain image model over this account's photo port. */
    send: (input: ConversationPhotoSendInput) =>
      sendPhotosThroughModel(port, input),
  });
}

/** Binds API-key meal photo consent to the vendor's active Keychain credential epoch,
 * while leaving non-registry providers unchanged (`undefined`). */
export async function photoConsentCredentialEpoch(
  providerId: string,
): Promise<string | null | undefined> {
  const { apiKeyProviderDescriptor } =
    require('../../providers/apiKey/apiKeyProviderRegistry') as typeof import('../../providers/apiKey/apiKeyProviderRegistry');
  if (!apiKeyProviderDescriptor(providerId)) return undefined;
  const { settingsConsentCredential } =
    require('../../agent/execution/settingsConsentCredential') as typeof import('../../agent/execution/settingsConsentCredential');
  const credential = await settingsConsentCredential(providerId);
  return credential?.epoch ?? null;
}

/** Captures every remote photo-capable credential mutation witness so a key or
 * account change aborts in-flight meal photo recognition without naming vendors. */
export function capturePhotoModelCredentialFence(): () => boolean {
  const { chatGPTCredentialMutation } =
    require('../../providers/chatGPTConsentIdentity') as typeof import('../../providers/chatGPTConsentIdentity');
  const { apiKeyProviderRegistry } = (() => ({
    apiKeyProviderRegistry:
      require('../../providers/apiKey/apiKeyProviderRegistry') as typeof import('../../providers/apiKey/apiKeyProviderRegistry'),
  }))();
  const { apiKeyCredentialMutation } =
    require('../../providers/apiKey/apiKeyCredentialMutation') as typeof import('../../providers/apiKey/apiKeyCredentialMutation');
  const witnesses = [
    chatGPTCredentialMutation.capture(),
    ...apiKeyProviderRegistry.apiKeyProviders.map(
      descriptor => apiKeyCredentialMutation(descriptor.id)?.capture() ?? null,
    ),
  ];
  return () => witnesses.every(witness => witness?.() === true);
}

/** Notifies callers whenever any remote photo-capable account or key changes. */
export function subscribePhotoModelCredentials(
  listener: () => void,
): () => void {
  const { chatGPTCredentialMutation } =
    require('../../providers/chatGPTConsentIdentity') as typeof import('../../providers/chatGPTConsentIdentity');
  const { apiKeyProviders } =
    require('../../providers/apiKey/apiKeyProviderRegistry') as typeof import('../../providers/apiKey/apiKeyProviderRegistry');
  const { apiKeyCredentialMutation } =
    require('../../providers/apiKey/apiKeyCredentialMutation') as typeof import('../../providers/apiKey/apiKeyCredentialMutation');
  const stops = [
    chatGPTCredentialMutation.subscribe(listener, listener),
    ...apiKeyProviders.flatMap(descriptor => {
      const mutation = apiKeyCredentialMutation(descriptor.id);
      return mutation ? [mutation.subscribe(listener)] : [];
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
