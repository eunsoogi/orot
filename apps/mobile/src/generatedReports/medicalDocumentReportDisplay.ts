import type { EvidenceReference } from '@orot/agent-runtime';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import { t } from '../i18n';

export type SavedMedicalDocument = {
  readonly title: string;
  /** User-confirmed exam date (YYYY-MM-DD), or null when unconfirmed. */
  readonly examDate: string | null;
};

/** Fixed when the report is saved and stored with it; never re-read later. */
export type SavedMedicalDocumentContext = {
  /** Cited imported-document excerpts, keyed by their saved reference. */
  readonly citations: Readonly<
    Record<string, SavedMedicalDocument & { readonly page: number | null }>
  >;
  /** Current documents the report did not reflect at save, with the reason. */
  readonly notices: readonly {
    readonly reason: 'not_read' | 'outside_period';
    readonly documents: readonly SavedMedicalDocument[];
  }[];
};

const MAX_NAMED = 3;

const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

function document(value: unknown): SavedMedicalDocument | undefined {
  const row = object(value);
  if (
    typeof row?.title !== 'string' ||
    !row.title ||
    (row.examDate !== null && typeof row.examDate !== 'string')
  )
    return;
  return { title: row.title, examDate: row.examDate };
}

/** Reads the stored copy defensively; anything malformed is left out. */
export function parseSavedMedicalDocumentContext(
  value: unknown,
): SavedMedicalDocumentContext | undefined {
  const saved = object(value);
  const citations = object(saved?.citations);
  if (!saved || !citations || !Array.isArray(saved.notices)) return;
  return {
    citations: Object.fromEntries(
      Object.entries(citations).flatMap(([key, entry]) => {
        const named = document(entry);
        const page = object(entry)?.page;
        return named && (page === null || typeof page === 'number')
          ? [[key, { ...named, page }]]
          : [];
      }),
    ),
    notices: saved.notices.flatMap(entry => {
      const notice = object(entry);
      const documents = Array.isArray(notice?.documents)
        ? notice.documents.flatMap(item => document(item) ?? [])
        : [];
      return (notice?.reason === 'not_read' ||
        notice?.reason === 'outside_period') &&
        documents.length
        ? [{ reason: notice.reason, documents }]
        : [];
    }),
  };
}

const dated = (date: string | null) =>
  date
    ? t('medicalDocument.citation.examDate', { date })
    : t('medicalDocument.citation.examDateUnknown');

type CitedDocument = {
  readonly title: string | null;
  readonly examDate: string | null;
  readonly page: number | null;
};

/** The parts of one cited excerpt's name: title, exam date (or unconfirmed), page. */
export function medicalDocumentLabelParts(entry: CitedDocument): string[] {
  return [
    entry.title ?? t('dailyReport.document.untitled'),
    dated(entry.examDate),
    ...(entry.page === null
      ? []
      : [t('medicalDocument.citation.page', { page: entry.page })]),
  ];
}

/** One cited excerpt as title · exam date (or unconfirmed) · page. */
export function medicalDocumentLabel(entry: CitedDocument): string {
  return medicalDocumentLabelParts(entry).join(' · ');
}

/** The source label of a saved cited excerpt, from the saved copy only. */
export function savedMedicalDocumentLabel(
  context: SavedMedicalDocumentContext | undefined,
) {
  return (reference: EvidenceReference) => {
    const entry = context?.citations[stableJson(reference)];
    return entry ? medicalDocumentLabel(entry) : undefined;
  };
}

/** One display line per saved notice. */
export function savedMedicalDocumentNotices(
  context: SavedMedicalDocumentContext | undefined,
): readonly string[] {
  // Judged from the saved copy alone: a report saved without document
  // information (before this field, or when its save-time read failed).
  if (!context) return [t('medicalDocument.notice.notSaved')];
  return context.notices.map(({ reason, documents }) => {
    const named = documents
      .slice(0, MAX_NAMED)
      .map(item =>
        t('medicalDocument.notice.document', {
          title: item.title,
          date: dated(item.examDate),
        }),
      )
      .join(', ');
    const rest = documents.length - MAX_NAMED;
    const listed =
      rest > 0
        ? `${named} ${t('medicalDocument.notice.more', { count: rest })}`
        : named;
    return reason === 'not_read'
      ? t('medicalDocument.notice.notRead', { documents: listed })
      : t('medicalDocument.notice.outsidePeriod', { documents: listed });
  });
}
