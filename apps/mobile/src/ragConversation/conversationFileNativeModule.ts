import { DEFAULT_MULTI_AGENT_BUDGET } from '@orot/agent-runtime';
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

export type ConversationLocalFileText = Readonly<{
  contentHash: string;
  sections: readonly Readonly<{ text: string; pageNumber?: number }>[];
}>;

// The selected-file-only bridge mirrors the common bounded evidence contract used by its native reader.
const localFileLimit = DEFAULT_MULTI_AGENT_BUDGET;

export async function consumeVerifiedLocalFileText(
  draftKey: string,
  receipt: ConversationFileReceipt,
  signal?: AbortSignal,
): Promise<
  | ({ readonly status: 'available' } & ConversationLocalFileText)
  | {
      readonly status:
        'busy' | 'cancelled' | 'unavailable' | 'unreadable' | 'size_exceeded';
    }
> {
  const unavailable = { status: 'unavailable' } as const;
  const cancelled = { status: 'cancelled' } as const;
  const tooLarge = { status: 'size_exceeded' } as const;
  if (signal?.aborted) return cancelled;
  const mod = nativeModule();
  const cancel = () => {
    mod?.removeFile?.(draftKey, receipt.id).catch(() => {});
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const extracted = await mod?.consumeVerifiedLocalText?.(
      draftKey,
      receipt.id,
      receipt.mediaType,
      receipt.byteCount,
    );
    if (signal?.aborted) return cancelled;
    if (typeof extracted !== 'object' || !extracted || Array.isArray(extracted))
      return unavailable;
    const raw = extracted as Record<string, unknown>;
    if (
      Object.keys(raw).length !== 5 ||
      raw.receiptId !== receipt.id ||
      raw.mediaType !== receipt.mediaType ||
      raw.byteCount !== receipt.byteCount ||
      typeof raw.contentHash !== 'string' ||
      !/^sha256:[0-9a-f]{64}$/u.test(raw.contentHash) ||
      !Array.isArray(raw.sections) ||
      raw.sections.length === 0 ||
      (receipt.mediaType === 'text/plain' && raw.sections.length !== 1)
    )
      return unavailable;
    if (raw.sections.length > localFileLimit.maxEvidenceItems) return tooLarge;
    let remaining = localFileLimit.maxPayloadBytes;
    const sections: ConversationLocalFileText['sections'][number][] = [];
    for (const value of raw.sections) {
      if (typeof value !== 'object' || !value || Array.isArray(value))
        return unavailable;
      const { text, pageNumber } = value as Record<string, unknown>;
      const pdf = receipt.mediaType === 'application/pdf';
      if (
        typeof text !== 'string' ||
        Object.keys(value).length !== (pdf ? 2 : 1) ||
        (pdf ? pageNumber !== sections.length + 1 : pageNumber !== undefined)
      )
        return unavailable;
      if (signal?.aborted) return cancelled;
      if (text.length > remaining) return tooLarge;
      const bytes = new TextEncoder().encode(text).length;
      if (bytes > remaining) return tooLarge;
      if (!text.trim()) return unavailable;
      remaining -= bytes;
      sections.push(
        Object.freeze(
          pdf ? { text, pageNumber: sections.length + 1 } : { text },
        ),
      );
    }
    return Object.freeze({
      status: 'available',
      contentHash: raw.contentHash,
      sections: Object.freeze(sections),
    });
  } catch (error) {
    const code =
      typeof error === 'object' && error && 'code' in error
        ? error.code
        : undefined;
    if (signal?.aborted || code === 'CANCELLED') return cancelled;
    if (code === 'INVALID_SIZE') return tooLarge;
    if (code === 'BUSY') return { status: 'busy' };
    return code === 'INVALID_CONTENT' ? { status: 'unreadable' } : unavailable;
  } finally {
    signal?.removeEventListener('abort', cancel);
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
