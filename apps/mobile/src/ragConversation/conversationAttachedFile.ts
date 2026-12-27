import { t } from '../i18n';

/** What a saved file question keeps about its file. The original, its text and
 * anything derived from them (such as its hash) are never part of this. */
export type ConversationAttachedFile = {
  /** For display only. It is never sent to a model. */
  readonly name?: string;
  readonly mediaType: 'application/pdf' | 'text/plain';
  /** The validated answer cited this file as its source. */
  readonly cited: boolean;
};

const maximumNameLength = 255;

/** One displayable line. Control and direction marks could disguise a name. */
export function attachedFileName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = value
    .replace(
      /[\p{Cc}\p{Zl}\p{Zp}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu,
      '',
    )
    .trim();
  return Array.from(name).slice(0, maximumNameLength).join('') || undefined;
}

/** Saved JSON is untrusted. An unknown field drops this metadata, not the answer. */
export function parseConversationAttachedFile(
  value: unknown,
): ConversationAttachedFile | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined;
  const { name, mediaType, cited, ...unknown } = value as Record<
    string,
    unknown
  >;
  if (
    Object.keys(unknown).length ||
    (mediaType !== 'application/pdf' && mediaType !== 'text/plain') ||
    typeof cited !== 'boolean'
  )
    return undefined;
  const shown = attachedFileName(name);
  return { ...(shown ? { name: shown } : {}), mediaType, cited };
}

/** The file's own name, or its kind when no name was kept. */
export function attachedFileLabel(file: {
  readonly name?: string;
  readonly isPdf: boolean;
}) {
  return (
    file.name ??
    t(
      file.isPdf
        ? 'ragConversation.file.pdfLabel'
        : 'ragConversation.file.textLabel',
    )
  );
}
