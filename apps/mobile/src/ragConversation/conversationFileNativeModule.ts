import { optionalNativeModule } from '../native/requireNativeModule';
import type { SelectedApiDocument } from '../providers/apiKey/apiKeyProviderTypes';
import { attachedFileName } from './conversationAttachedFile';
import {
  asRecord,
  matchesReceipt,
  readSections,
  type ConversationFileReadFailure,
} from './conversationFileReadValidation';

export interface ConversationFileReceipt {
  readonly id: string;
  readonly mediaType: 'application/pdf' | 'text/plain';
  readonly byteCount: number;
  /** For display only. It is never sent to a model. */
  readonly name?: string;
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
  consumeVerifiedLocalText?(
    draftKey: string,
    receiptId: string,
    mediaType: string,
    byteCount: number,
  ): Promise<unknown>;
  consumeVerifiedOriginal(
    draftKey: string,
    receiptId: string,
    mediaType: string,
    byteCount: number,
  ): Promise<unknown>;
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
  const name = attachedFileName(result.name);
  return Object.freeze({
    id: result.id,
    mediaType: result.mediaType,
    byteCount: result.byteCount,
    ...(name ? { name } : {}),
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

/** One single-use native read. Aborting it retires only this receipt. */
async function consumeOnce<Result>(
  draftKey: string,
  receipt: ConversationFileReceipt,
  signal: AbortSignal | undefined,
  method: 'consumeVerifiedLocalText' | 'consumeVerifiedOriginal',
  project: (
    raw: Record<string, unknown>,
  ) => Result | ConversationFileReadFailure,
): Promise<Result | ConversationFileReadFailure> {
  if (signal?.aborted) return { status: 'cancelled' };
  const mod = nativeModule();
  const cancel = () => {
    mod?.removeFile?.(draftKey, receipt.id).catch(() => {});
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const raw = asRecord(
      await mod?.[method]?.(
        draftKey,
        receipt.id,
        receipt.mediaType,
        receipt.byteCount,
      ),
    );
    if (signal?.aborted) return { status: 'cancelled' };
    return raw && matchesReceipt(raw, receipt)
      ? project(raw)
      : { status: 'unavailable' };
  } catch (error) {
    const code = asRecord(error)?.code;
    if (signal?.aborted || code === 'CANCELLED') return { status: 'cancelled' };
    if (code === 'INVALID_SIZE') return { status: 'size_exceeded' };
    if (code === 'BUSY') return { status: 'busy' };
    return {
      status: code === 'INVALID_CONTENT' ? 'unreadable' : 'unavailable',
    };
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

/** The text extracted on the device. The original never crosses this bridge. */
export function consumeVerifiedLocalFileText(
  draftKey: string,
  receipt: ConversationFileReceipt,
  signal?: AbortSignal,
) {
  return consumeOnce(
    draftKey,
    receipt,
    signal,
    'consumeVerifiedLocalText',
    raw => {
      if (Object.keys(raw).length !== 5) return { status: 'unavailable' };
      const sections = readSections(raw.sections, receipt);
      return typeof sections === 'string'
        ? { status: sections }
        : Object.freeze({
            status: 'available' as const,
            contentHash: String(raw.contentHash),
            sections,
          });
    },
  );
}

/** The original for a model that takes documents, with the text extracted on
 * the device so its source can open. Text that is missing, unreadable or over
 * the limit leaves `sections` empty and does not stop the original. */
export function consumeVerifiedConversationFile(
  draftKey: string,
  receipt: ConversationFileReceipt,
  signal?: AbortSignal,
) {
  return consumeOnce(
    draftKey,
    receipt,
    signal,
    'consumeVerifiedOriginal',
    raw => {
      const { base64, utf8Text } = raw;
      const plain = receipt.mediaType === 'text/plain';
      if (
        typeof base64 !== 'string' ||
        !base64 ||
        (plain && (typeof utf8Text !== 'string' || !utf8Text))
      )
        return { status: 'unavailable' };
      const sections = readSections(raw.sections, receipt);
      const original: SelectedApiDocument = Object.freeze({
        base64,
        mediaType: receipt.mediaType,
        byteCount: receipt.byteCount,
        ...(plain ? { utf8Text: String(utf8Text) } : {}),
      });
      return Object.freeze({
        status: 'available' as const,
        contentHash: String(raw.contentHash),
        sections: typeof sections === 'string' ? [] : sections,
        original,
      });
    },
  );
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
