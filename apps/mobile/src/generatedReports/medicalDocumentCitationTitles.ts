import { STORAGE_TABLES } from '@orot/storage';
import type { SqlExecutor } from '@orot/storage';
import type { EvidenceReference } from '@orot/agent-runtime';
import { t } from '../i18n';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';

/** A saved source: the cited reference plus the storage rows it was read from. */
interface SavedCitationSource {
  readonly reference: EvidenceReference;
  readonly records?: readonly { readonly kind: string; readonly id: string }[];
}

export type MedicalDocumentCitationTitles = (
  reference: EvidenceReference,
) => string | undefined;

const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/**
 * Builds the visible source name of each cited imported-document excerpt:
 * the document title, its user-confirmed exam date (or "unconfirmed"), and
 * the page. Read from the current stored rows of the saved sources, so a
 * saved report shows them without new generation; other citations keep
 * their existing label.
 */
export async function readMedicalDocumentCitationTitles(
  tx: SqlExecutor,
  sources: readonly SavedCitationSource[],
): Promise<MedicalDocumentCitationTitles> {
  const spanIds = new Map<string, string>();
  for (const source of sources) {
    const span = source.records?.find(
      record => record.kind === 'evidence_span',
    );
    if (span) spanIds.set(stableJson(source.reference), span.id);
  }
  if (!spanIds.size) return () => undefined;
  const { rows } = await tx.execute(
    `SELECT span.id AS id, span.payload_json AS span_json, parent.payload_json AS parent_json
     FROM ${STORAGE_TABLES.evidence_span.table} span
     JOIN ${STORAGE_TABLES.source_record.table} parent
       ON parent.id = json_extract(span.payload_json, '$.sourceRecordId')
     JOIN json_each(?) wanted ON wanted.value = span.id
     WHERE json_extract(parent.payload_json, '$.sourceKind') = 'medical_document'`,
    [JSON.stringify([...new Set(spanIds.values())])],
  );
  const titles = new Map<string, string>();
  for (const row of rows) {
    try {
      const span = object(JSON.parse(String(row.span_json)));
      const parent = object(JSON.parse(String(row.parent_json)));
      const title =
        typeof parent?.title === 'string' && parent.title.trim()
          ? parent.title.trim()
          : undefined;
      if (!span || !title) continue;
      const effectiveAt =
        typeof span.effectiveAt === 'string' ? span.effectiveAt : undefined;
      const page = object(span.locator)?.pageNumber;
      titles.set(
        String(row.id),
        [
          title,
          effectiveAt
            ? t('medicalDocument.citation.examDate', {
                date: effectiveAt.slice(0, 10),
              })
            : t('medicalDocument.citation.examDateUnknown'),
          ...(typeof page === 'number'
            ? [t('medicalDocument.citation.page', { page })]
            : []),
        ].join(' · '),
      );
    } catch {
      // An unreadable row keeps the generic source label.
    }
  }
  return reference => {
    const id = spanIds.get(stableJson(reference));
    return id ? titles.get(id) : undefined;
  };
}
