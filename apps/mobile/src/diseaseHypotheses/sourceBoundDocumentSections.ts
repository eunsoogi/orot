import type { JsonObject, JsonValue } from '@orot/model-runtime';
import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import { t } from '../i18n';

const PREFIX = 'medical_document: ';

/** One imported medical document excerpt returned by local-medical-documents. */
export type SourceBoundDocument = {
  readonly id: string;
  readonly title: string | null;
  readonly examDate: string | null;
  readonly lines: readonly string[];
};

const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Recognizes only the app-authored `medical_document:` excerpt envelope
 * (see `medicalDocumentEvidenceContent` in @orot/rag). Any other shape is
 * unknown and keeps the caller's original fail-closed behavior.
 * `examDate` is the user-confirmed exam date only; the import time is never
 * used as an exam date.
 */
export function sourceBoundDocument(
  item: EvidenceItem,
): SourceBoundDocument | undefined {
  if (item.sourceKind !== 'personal_record' || !item.content.startsWith(PREFIX))
    return;
  try {
    const value: unknown = JSON.parse(item.content.slice(PREFIX.length));
    if (
      !object(value) ||
      !(value.title === null || typeof value.title === 'string') ||
      !(
        (value.examDateStatus === 'user_confirmed' &&
          typeof value.examDate === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/u.test(value.examDate)) ||
        (value.examDateStatus === 'unknown' && value.examDate === null)
      ) ||
      !Array.isArray(value.lines) ||
      value.lines.some(line => typeof line !== 'string')
    )
      return;
    return {
      id: item.evidenceId,
      title: value.title?.trim() ? value.title.trim() : null,
      examDate: value.examDate as string | null,
      lines: value.lines as string[],
    };
  } catch {
    return;
  }
}

/** Imported medical document excerpts in the same final group. They are
 * selected, not summarized, so their values stay source-bound like topics. */
export function sourceBoundRecordDocuments(
  input: TaskResponderInput,
): SourceBoundDocument[] {
  return input.evidence.items.flatMap(item => {
    const document = sourceBoundDocument(item);
    return document ? [document] : [];
  });
}

/** The model only decides whether each returned document belongs in the
 * summary. Values are never model-written, so they cannot be misquoted. */
export function documentSelectionSchema(
  documents: readonly SourceBoundDocument[],
): JsonObject {
  return {
    type: 'object',
    description:
      'For each imported medical document source key choose include when it is relevant to the request, otherwise omit. The app shows its title, exam date and original lines.',
    required: documents.map(document => document.id),
    additionalProperties: false,
    properties: Object.fromEntries(
      documents.map(document => [
        document.id,
        { type: 'string', enum: ['include', 'omit'] },
      ]),
    ),
  };
}

/**
 * Renders a selected document as one section cited only to that document.
 * Original lines are copied verbatim and whole; when they exceed the shared
 * section bound, only the leading whole lines are shown and the section says
 * so. Returns `null` for an omitted document and `undefined` for an invalid
 * selection, which the caller treats as a rejected response.
 */
export function renderDocumentSection(
  choice: unknown,
  document: SourceBoundDocument,
  maxCharacters: number,
): JsonObject | null | undefined {
  if (choice === 'omit') return null;
  if (choice !== 'include') return;
  const header = document.examDate
    ? t('computedTopic.documentExamDate', { date: document.examDate })
    : t('computedTopic.documentExamDateUnknown');
  const lines: string[] = [header];
  let length = header.length;
  let shortened = false;
  for (const raw of document.lines) {
    const line = raw.trim();
    if (!line) continue;
    if (length + 1 + line.length > maxCharacters) {
      shortened = true;
      break;
    }
    lines.push(line);
    length += 1 + line.length;
  }
  // A header without any original line would be an empty claim.
  if (lines.length < 2) return;
  return {
    title: document.title
      ? t('computedTopic.title.namedDocument', { title: document.title })
      : t('computedTopic.title.document'),
    summary: lines.join('\n'),
    supportingEvidence: [document.id],
    contraryEvidence: [],
    uncertaintyNotes: shortened
      ? [t('computedTopic.documentExcerptShortened')]
      : [],
    missingData: [],
  } satisfies Record<string, JsonValue>;
}

/** Exact-key selections for every returned document, in source order.
 * Missing, extra or unknown selections reject the whole response. */
export function renderDocumentSections(
  selections: unknown,
  documents: readonly SourceBoundDocument[],
  maxCharacters: number,
): JsonObject[] | undefined {
  if (!documents.length) return selections === undefined ? [] : undefined;
  if (!object(selections)) return;
  const ids = documents.map(document => document.id);
  if (
    Object.keys(selections).length !== ids.length ||
    Object.keys(selections).some(id => !ids.includes(id))
  )
    return;
  const sections: JsonObject[] = [];
  for (const document of documents) {
    const section = renderDocumentSection(
      selections[document.id],
      document,
      maxCharacters,
    );
    if (section === undefined) return;
    if (section) sections.push(section);
  }
  return sections;
}
