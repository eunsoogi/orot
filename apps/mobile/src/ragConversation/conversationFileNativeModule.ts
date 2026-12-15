import { optionalNativeModule } from '../native/requireNativeModule';

export interface ConversationFileReceipt {
  readonly id: string;
  readonly mediaType: 'application/pdf' | 'text/plain';
  readonly byteCount: number;
}

export interface VerifiedConversationFilePayload {
  readonly base64: string;
  readonly mediaType: 'application/pdf' | 'text/plain';
  readonly byteCount: number;
  readonly utf8Text?: string;
}

export type ConversationFilePickerErrorCode =
  'UNSUPPORTED_TYPE' | 'INVALID_SIZE' | 'INVALID_CONTENT' | 'UNAVAILABLE';

interface NativeConversationFilePickerModule {
  pickFile(
    draftKey: string,
    maximumBytes: number,
  ): Promise<ConversationFileReceipt | null>;
  removeFile(draftKey: string, receiptId: string): Promise<null>;
  invalidateDraft(draftKey: string): Promise<null>;
  consumeVerifiedOriginal(
    draftKey: string,
    receiptId: string,
    mediaType: string,
    byteCount: number,
  ): Promise<VerifiedConversationFilePayload>;
}

function nativeModule(): NativeConversationFilePickerModule | undefined {
  return optionalNativeModule<NativeConversationFilePickerModule>(
    'ConversationFilePickerModule',
  );
}

/** Single TypeScript wrapper for ConversationFilePickerModule. */
export function hasConversationFilePicker(): boolean {
  return Boolean(nativeModule());
}

export async function pickConversationFile(
  draftKey: string,
  maximumBytes: number,
): Promise<ConversationFileReceipt | null> {
  const mod = nativeModule();
  if (!mod)
    throw Object.assign(new Error('Unavailable'), { code: 'UNAVAILABLE' });
  const result = await mod.pickFile(draftKey, maximumBytes);
  if (!result) return null;
  if (
    typeof result.id !== 'string' ||
    (result.mediaType !== 'application/pdf' &&
      result.mediaType !== 'text/plain') ||
    typeof result.byteCount !== 'number'
  ) {
    throw Object.assign(new Error('Invalid receipt'), { code: 'UNAVAILABLE' });
  }
  return Object.freeze({
    id: result.id,
    mediaType: result.mediaType,
    byteCount: result.byteCount,
  });
}

export async function removeConversationFile(
  draftKey: string,
  receiptId: string,
): Promise<void> {
  await nativeModule()?.removeFile(draftKey, receiptId);
}

export async function invalidateConversationFileDraft(
  draftKey: string,
): Promise<void> {
  await nativeModule()?.invalidateDraft(draftKey);
}

export async function consumeVerifiedConversationFile(
  draftKey: string,
  receipt: ConversationFileReceipt,
): Promise<VerifiedConversationFilePayload | null> {
  const mod = nativeModule();
  if (!mod) return null;
  try {
    const payload = await mod.consumeVerifiedOriginal(
      draftKey,
      receipt.id,
      receipt.mediaType,
      receipt.byteCount,
    );
    const hasValidText =
      receipt.mediaType !== 'text/plain' ||
      (typeof payload.utf8Text === 'string' && payload.utf8Text.length > 0);
    if (
      typeof payload.base64 !== 'string' ||
      !payload.base64 ||
      payload.mediaType !== receipt.mediaType ||
      payload.byteCount !== receipt.byteCount ||
      !hasValidText
    ) {
      return null;
    }
    return Object.freeze({
      base64: payload.base64,
      mediaType: payload.mediaType,
      byteCount: payload.byteCount,
      ...(receipt.mediaType === 'text/plain'
        ? { utf8Text: payload.utf8Text }
        : {}),
    });
  } catch {
    return null;
  }
}

export function conversationFileErrorCode(
  error: unknown,
): ConversationFilePickerErrorCode {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  if (
    code === 'UNSUPPORTED_TYPE' ||
    code === 'INVALID_SIZE' ||
    code === 'INVALID_CONTENT'
  ) {
    return code;
  }
  return 'UNAVAILABLE';
}
