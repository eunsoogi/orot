import type { ProviderError } from '@orot/model-runtime';
import {
  captureDirectPhotoGroup,
  chatGPTPlanDirectPhoto,
  isBoundedInlineJPEG,
} from '@orot/provider-openai';
import { canDiscloseDirectPhoto } from '../../agent/execution/directPhotoConsentScope';
import type { SelectedAiResolution } from './provider';

/**
 * The one provider-neutral question features ask before sending a photo: "can the
 * selected conversation model receive photos?" Feature code (such as the meal menu
 * lookup) never branches on a provider name. Today only some ChatGPT plan models have
 * a photo port; the provider-specific checks stay inside this module, so a later
 * provider with photo input joins here without changes to feature code.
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
      send(input: ConversationPhotoSendInput): Promise<ConversationPhotoReply>;
    };

/** One inline photo accepted by every photo port: a JPEG of at most 2MB. */
export function isSendablePhotoJPEG(value: string): boolean {
  return isBoundedInlineJPEG(value);
}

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

export function conversationModelPhotoInput(
  selected: SelectedAiResolution,
): ConversationPhotoInput {
  if (selected.status === 'selection-required') return { status: 'unselected' };
  if (selected.status !== 'ready') return { status: 'unavailable' };
  const { provider, modelId, option } = selected;
  const sender = chatGPTPlanDirectPhoto(provider);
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
    !option.displayName.trim()
  )
    return { status: 'unsupported' };
  return Object.freeze({
    status: 'supported' as const,
    providerId: provider.id,
    modelId,
    recipient: selected.recipient,
    providerName: provider.displayName,
    modelName: option.displayName,
    async send(
      input: ConversationPhotoSendInput,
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
      if (!photos || input.prompt.length > 4000)
        return { status: 'failed', reason: 'unavailable' };
      let failure: ProviderError | undefined;
      try {
        const text = await sender.send({
          text: input.prompt,
          ...(photos.length === 1
            ? { jpegBase64: photos[0]! }
            : { jpegBase64s: photos }),
          signal,
          isCurrent: current,
          onFailure: error => {
            failure = error;
          },
        });
        if (!current()) return { status: 'cancelled' };
        if (text) return { status: 'text', text };
      } catch {
        if (!current()) return { status: 'cancelled' };
      }
      return { status: 'failed', reason: conversationPhotoFailure(failure) };
    },
  });
}
