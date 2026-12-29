import {
  boundImageInputPort,
  isBoundedInlineJPEG,
  providerProcessingLocation,
  type StructuredOutputFormat,
} from '@orot/model-runtime';
import { canDiscloseDirectPhoto } from '../../agent/execution/directPhotoConsentScope';
import { usesPhotoCredentialEpoch } from '../../providers/photoCredentials';
import { imageInputPort } from '../../providers/imageInputPort';
import { sendPhotosThroughModel } from './photoModelSend';
import type { SelectedAiResolution } from './provider';

/**
 * Account image transport and purpose-specific consent are independent. The
 * selected model must own the port. Only the calling feature can authorize bytes.
 */
export type ConversationPhotoFailure =
  'offline' | 'auth' | 'quota' | 'refused' | 'unavailable';

export type ConversationPhotoReply =
  | { readonly status: 'text'; readonly text: string }
  | {
      readonly status: 'failed';
      readonly reason: ConversationPhotoFailure;
      /** Preserve exact provider evidence without changing generic feature recovery reasons. */
      readonly providerErrorCode?: 'context_limit';
      /** The service replied with this error; absent when no reply arrived. */
      readonly answered?: true;
    }
  | { readonly status: 'cancelled' };

export interface ConversationPhotoSendInput {
  /** One to three bounded inline JPEGs, already normalized and free of metadata. */
  readonly jpegBase64s: readonly string[];
  /** An explicit caption or instruction, without records or earlier conversation. */
  readonly prompt: string;
  readonly responseFormat?: StructuredOutputFormat;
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
      readonly structuredOutput?: true;
      /** Absent means remote. `on-device` keeps photo bytes on this iPhone. */
      readonly destination?: 'on-device' | 'remote';
      send(input: ConversationPhotoSendInput): Promise<ConversationPhotoReply>;
    };

/** One inline photo accepted by every photo port: a JPEG of at most 2MB. */
export function isSendablePhotoJPEG(value: string): boolean {
  return isBoundedInlineJPEG(value);
}

export { conversationPhotoFailure } from './photoModelSend';

type PhotoSelection = Extract<SelectedAiResolution, { status: 'ready' }>;

/** All account photo paths use the exact selection. A platform image port
 * cannot stand in for a reviewed account, even if the model names coincide. */
function matchesAccountSelection(selected: PhotoSelection) {
  const { provider, modelId, option, selection } = selected;
  return (
    selected.remoteProcessing &&
    option.privacyBoundary === 'selected-context-remote' &&
    providerProcessingLocation(provider.capabilities) === 'remote' &&
    selection.providerId === provider.id &&
    selection.modelId === modelId &&
    option.provider === provider &&
    option.modelId === modelId &&
    Boolean(option.displayName.trim())
  );
}

function selectedAccountPhoto(selected: PhotoSelection) {
  if (!matchesAccountSelection(selected)) return;
  const { provider, modelId } = selected;
  const route = imageInputPort(provider, selected.recipient);
  if (
    route?.recipient === selected.recipient &&
    route.port.destination === 'remote' &&
    route.port.model === modelId
  )
    return route;
}

/** The direct composer additionally binds the named recipient before review.
 * Its caller verifies the live Settings grant and the attachment owner. */
export function conversationPhotoDelivery(selected: PhotoSelection) {
  if (selected.option.availability.status !== 'available')
    return { status: 'unavailable' as const };
  const route = selectedAccountPhoto(selected);
  if (!route) return { status: 'unsupported' as const };
  const { provider, recipient } = selected;
  const { port } = route;
  return {
    status: 'supported' as const,
    port,
    current: () =>
      selected.provider === provider &&
      selected.recipient === recipient &&
      selected.modelId === port.model &&
      selected.option.availability.status === 'available' &&
      matchesAccountSelection(selected) &&
      boundImageInputPort(provider) === port,
  };
}

export function conversationModelPhotoInput(
  selected: SelectedAiResolution,
): ConversationPhotoInput {
  if (selected.status === 'selection-required') return { status: 'unselected' };
  if (selected.status !== 'ready') return { status: 'unavailable' };
  const { provider, modelId, option } = selected;
  const route = selectedAccountPhoto(selected);
  if (
    !route ||
    !canDiscloseDirectPhoto({
      provider,
      modelId,
      privacyBoundary: option.privacyBoundary,
    })
  )
    return { status: 'unsupported' };
  if (option.availability.status !== 'available')
    return { status: 'unavailable' };
  const { port } = route;
  return Object.freeze({
    status: 'supported' as const,
    providerId: provider.id,
    modelId,
    recipient: selected.recipient,
    providerName: provider.displayName,
    modelName: option.displayName,
    ...(port.structuredOutput ? { structuredOutput: true as const } : {}),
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
  if (!usesPhotoCredentialEpoch(providerId)) return undefined;
  const { settingsConsentCredential } =
    require('../../agent/execution/settingsConsentCredential') as typeof import('../../agent/execution/settingsConsentCredential');
  const credential = await settingsConsentCredential(providerId);
  return credential?.epoch ?? null;
}

// Maintain the public feature entry point while the adapters own account changes.
export {
  capturePhotoModelCredentialFence,
  subscribePhotoModelCredentials,
} from '../../providers/photoCredentials';
