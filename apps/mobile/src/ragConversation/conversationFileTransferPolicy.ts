import type { ProviderCapabilities } from '@orot/model-runtime';

export type SupportedConversationFileFormat =
  | { readonly extension: 'pdf'; readonly mediaType: 'application/pdf' }
  | { readonly extension: 'txt'; readonly mediaType: 'text/plain' };

export type ConversationFileTransferDenial =
  | 'unsupported_format'
  | 'unsupported_model'
  | 'missing_size_limit'
  | 'size_exceeded'
  | 'missing_file_consent'
  | 'original_unverified';

export type ConversationFileTransferDecision =
  | {
      readonly allowed: true;
      readonly format: SupportedConversationFileFormat;
    }
  | {
      readonly allowed: false;
      readonly reason: ConversationFileTransferDenial;
    };

export interface ConversationFileTransferInput {
  readonly fileExtension: string;
  readonly mediaType: string;
  readonly byteCount: number;
  readonly maximumBytes: number | null | undefined;
  readonly capabilities: ProviderCapabilities;
  /** True only when the selected recipient exposes a verified typed document payload. */
  readonly recipientDocumentSupported: boolean;
  /** True only when the user granted explicit selected-file consent for this recipient. */
  readonly selectedFileConsentGranted: boolean;
  /** True only when live draft receipt and in-memory bytes match the validated original. */
  readonly originalVerified: boolean;
}

/** Matches the native ConversationFileValidation allowlist without silent conversion. */
export function resolveSupportedConversationFileFormat(
  fileExtension: string,
  mediaType: string,
): SupportedConversationFileFormat | null {
  const normalizedExtension = fileExtension.trim().toLowerCase();
  const normalizedMediaType = mediaType.trim().toLowerCase();
  if (
    normalizedExtension === 'pdf' &&
    normalizedMediaType === 'application/pdf'
  ) {
    return { extension: 'pdf', mediaType: 'application/pdf' };
  }
  if (normalizedExtension === 'txt' && normalizedMediaType === 'text/plain') {
    return { extension: 'txt', mediaType: 'text/plain' };
  }
  return null;
}

/**
 * Evaluates whether a staged file may be sent to the currently selected Conversation
 * recipient. Text-only or image-only provider capabilities never imply document support,
 * and photo consent is deliberately excluded from this contract.
 */
export function evaluateConversationFileTransfer(
  input: ConversationFileTransferInput,
): ConversationFileTransferDecision {
  const format = resolveSupportedConversationFileFormat(
    input.fileExtension,
    input.mediaType,
  );
  if (!format) {
    return { allowed: false, reason: 'unsupported_format' };
  }
  // Current ProviderInputType only defines text, image, and audio; a recipient must
  // explicitly advertise verified document-payload support instead of silent conversion.
  if (
    !input.recipientDocumentSupported ||
    input.capabilities.inputTypes.length === 0
  ) {
    return { allowed: false, reason: 'unsupported_model' };
  }
  if (
    typeof input.maximumBytes !== 'number' ||
    !Number.isSafeInteger(input.maximumBytes) ||
    input.maximumBytes <= 0
  ) {
    return { allowed: false, reason: 'missing_size_limit' };
  }
  if (
    !Number.isSafeInteger(input.byteCount) ||
    input.byteCount <= 0 ||
    input.byteCount > input.maximumBytes
  ) {
    return { allowed: false, reason: 'size_exceeded' };
  }
  if (!input.selectedFileConsentGranted) {
    return { allowed: false, reason: 'missing_file_consent' };
  }
  if (!input.originalVerified) {
    return { allowed: false, reason: 'original_unverified' };
  }
  return { allowed: true, format };
}

/** Pending or staged files must block text-only Send and Steer bypasses. */
export function shouldBlockTextOnlySendForFileDraft(state: {
  readonly pending: boolean;
  readonly staged: boolean;
}): boolean {
  return state.pending || state.staged;
}
