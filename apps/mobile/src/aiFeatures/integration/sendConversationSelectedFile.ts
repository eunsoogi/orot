import { canDiscloseSelectedFile } from '../../agent/execution/selectedFileConsentScope';
import { directFilePort } from '../../providers/directFilePort';
import type { SelectedApiDocument } from '../../providers/apiKey/apiKeyProviderTypes';
import { evaluateConversationFileTransfer } from '../../ragConversation/conversationFileTransferPolicy';
import type { SelectedAiResolution } from './provider';

type FileSelection = Extract<SelectedAiResolution, { status: 'ready' }>;

export type ConversationSelectedFileDecision = Readonly<{
  providerName: string;
  modelName: string;
  recipient: string;
  mediaType: 'application/pdf' | 'text/plain';
  byteCount: number;
  includesPrompt: boolean;
  transfer: 'document';
}>;

export type ConversationSelectedFileOutcome =
  | { readonly status: 'answer'; readonly text: string }
  | {
      readonly status:
        | 'unsupported_model'
        | 'unsupported_format'
        | 'size_exceeded'
        | 'refused'
        | 'route_changed'
        | 'cancelled'
        | 'unavailable';
    };

/**
 * Dispatches one explicitly selected, locally validated PDF or UTF-8 TXT file through
 * the selected recipient's approval-only document port. Never falls back to silent
 * text conversion, OCR, or photo consent.
 */
export function createConversationSelectedFileSend(input: {
  readonly selected: FileSelection;
  readonly fileExtension: string;
  readonly mediaType: string;
  readonly byteCount: number;
  readonly prompt: string;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  /** Live witness for the caller's selected recipient and model, such as the
   * settings selection store. Kept apart from `isCurrent` so a route change can
   * be reported to the user instead of looking like a silent cancellation. */
  readonly isRouteCurrent?: () => boolean;
  readonly readVerifiedOriginal: () => Promise<SelectedApiDocument | null>;
  readonly subscribeInvalidation: (listener: () => void) => () => void;
  readonly confirm: (
    decision: ConversationSelectedFileDecision,
    signal: AbortSignal,
  ) => Promise<boolean>;
}): () => Promise<ConversationSelectedFileOutcome> {
  const {
    selected,
    fileExtension,
    mediaType,
    byteCount,
    signal: ownerSignal,
    isCurrent,
    isRouteCurrent = () => true,
    readVerifiedOriginal,
    subscribeInvalidation,
    confirm,
  } = input;
  const prompt = input.prompt.trim();
  const { provider, modelId, recipient } = selected;
  const port = directFilePort(provider);
  const recipientSupported =
    Boolean(port) &&
    port?.model === modelId &&
    selected.remoteProcessing &&
    selected.selection.providerId === provider.id &&
    selected.selection.modelId === modelId &&
    selected.option.provider === provider &&
    selected.option.modelId === modelId &&
    selected.option.privacyBoundary === 'selected-context-remote' &&
    recipient === port?.recipient &&
    canDiscloseSelectedFile({
      provider,
      modelId,
      privacyBoundary: selected.option.privacyBoundary,
    }) &&
    Boolean(selected.option.displayName.trim());
  // Approval covers this exact route; re-read the live fields before each use.
  const availabilityOf = () => {
    const value: unknown = selected.option.availability;
    return typeof value === 'object' && value
      ? (value as { status?: unknown }).status
      : value;
  };
  const route = Object.freeze({
    option: selected.option,
    selection: selected.selection,
    providerId: selected.selection.providerId,
    selectedModelId: selected.selection.modelId,
    availability: availabilityOf(),
  });
  const routeOwned = () =>
    selected.provider === provider &&
    selected.modelId === modelId &&
    selected.recipient === recipient &&
    selected.selection === route.selection &&
    selected.selection.providerId === route.providerId &&
    selected.selection.modelId === route.selectedModelId &&
    selected.option === route.option &&
    selected.option.provider === provider &&
    selected.option.modelId === modelId &&
    availabilityOf() === route.availability &&
    directFilePort(provider) === port &&
    isRouteCurrent();

  let consumed = false;
  return async () => {
    if (consumed) return { status: 'cancelled' };
    consumed = true;
    const controller = new AbortController();
    const signal = controller.signal;
    const stop = () => controller.abort();
    const current = () => {
      try {
        return (
          !signal.aborted &&
          !ownerSignal.aborted &&
          isCurrent() &&
          isRouteCurrent()
        );
      } catch {
        return false;
      }
    };
    // The composer still owns this send, but the approved route moved. A user
    // cancel, replaced turn or unmount clears ownership and stays silent.
    const routeLost = () => {
      try {
        return !ownerSignal.aborted && isCurrent() && !routeOwned();
      } catch {
        return false;
      }
    };
    let unsubscribe: (() => void) | undefined;
    ownerSignal.addEventListener('abort', stop, { once: true });
    try {
      if (!current()) return { status: 'cancelled' };
      const precheck = evaluateConversationFileTransfer({
        fileExtension,
        mediaType,
        byteCount,
        maximumBytes: port?.maximumBytes,
        capabilities: provider.capabilities,
        recipientDocumentSupported: recipientSupported,
        selectedFileConsentGranted: true,
        originalVerified: true,
      });
      if (!precheck.allowed) {
        if (precheck.reason === 'unsupported_format') {
          return { status: 'unsupported_format' };
        }
        if (precheck.reason === 'size_exceeded') {
          return { status: 'size_exceeded' };
        }
        return { status: 'unsupported_model' };
      }
      if (!port || prompt.length > 4000) return { status: 'unavailable' };
      unsubscribe = subscribeInvalidation(stop);
      if (!current()) return { status: 'cancelled' };
      const decision: ConversationSelectedFileDecision = Object.freeze({
        providerName: provider.displayName,
        modelName: selected.option.displayName,
        recipient,
        mediaType: precheck.format.mediaType,
        byteCount,
        includesPrompt: Boolean(prompt),
        transfer: 'document',
      });
      let cancel!: () => void;
      const cancelled = new Promise<false>(resolve => {
        cancel = () => resolve(false);
        signal.addEventListener('abort', cancel, { once: true });
        if (signal.aborted) cancel();
      });
      let approved: boolean;
      try {
        approved = await Promise.race([
          cancelled,
          Promise.resolve().then(() => current() && confirm(decision, signal)),
        ]);
      } finally {
        signal.removeEventListener('abort', cancel);
      }
      if (!current()) {
        return { status: routeLost() ? 'route_changed' : 'cancelled' };
      }
      if (!approved) return { status: 'refused' };
      if (!routeOwned()) return { status: 'route_changed' };
      const document = await readVerifiedOriginal();
      // The one-time original is consumed now, so a route change reads as unavailable.
      if (!current()) {
        return { status: routeLost() ? 'unavailable' : 'cancelled' };
      }
      if (!routeOwned()) return { status: 'unavailable' };
      const finalCheck = evaluateConversationFileTransfer({
        fileExtension,
        mediaType: document?.mediaType ?? '',
        byteCount: document?.byteCount ?? 0,
        maximumBytes: port.maximumBytes,
        capabilities: provider.capabilities,
        recipientDocumentSupported: recipientSupported,
        selectedFileConsentGranted: approved,
        originalVerified: Boolean(
          document &&
          document.mediaType === precheck.format.mediaType &&
          document.byteCount === byteCount &&
          document.base64 &&
          (document.mediaType !== 'text/plain' ||
            (typeof document.utf8Text === 'string' &&
              document.utf8Text.length > 0)),
        ),
      });
      if (!finalCheck.allowed || !document) return { status: 'unavailable' };
      const text = await port.send({
        document,
        text: prompt,
        signal,
        isCurrent: () => current() && routeOwned(),
      });
      if (!current()) return { status: 'cancelled' };
      return text ? { status: 'answer', text } : { status: 'unavailable' };
    } catch {
      return { status: current() ? 'unavailable' : 'cancelled' };
    } finally {
      ownerSignal.removeEventListener('abort', stop);
      try {
        unsubscribe?.();
      } catch {
        /* No disposal error changes a terminal result. */
      }
    }
  };
}
