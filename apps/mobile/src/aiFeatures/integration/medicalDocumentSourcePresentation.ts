import { t } from '../../i18n';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import {
  medicalDocumentExamDate,
  medicalDocumentPage,
} from '../../healthEvidence/medicalDocumentExcerpt';
import {
  presentEvidenceSource,
  type EvidenceSourceDetailSection,
} from './evidenceSourcePresentation';
import type { EvidenceSourceDocument } from './evidenceRegistry';

type SourceRecordEntry = Extract<
  LocalHealthEvidenceRecord,
  { kind: 'source_record' }
>;

function documentSource(
  entry: LocalHealthEvidenceRecord,
  records: readonly LocalHealthEvidenceRecord[],
): SourceRecordEntry | undefined {
  if (entry.kind === 'source_record')
    return entry.record.sourceKind === 'medical_document' ? entry : undefined;
  if (entry.kind !== 'evidence_span') return;
  const parentId = entry.record.sourceRecordId;
  return records.find(
    (item): item is SourceRecordEntry =>
      item.kind === 'source_record' &&
      item.record.id === parentId &&
      item.record.sourceKind === 'medical_document',
  );
}

function spanPage(
  entry: Extract<LocalHealthEvidenceRecord, { kind: 'evidence_span' }>,
): number | null {
  return (
    medicalDocumentPage(entry.record.locator) ?? entry.record.pageNumber ?? null
  );
}

/** The pages this detail cites: the span's own page, or every cited span's page on the source. */
function citedPages(
  entry: LocalHealthEvidenceRecord,
  source: SourceRecordEntry,
  records: readonly LocalHealthEvidenceRecord[],
): number[] {
  const spans =
    entry.kind === 'evidence_span'
      ? [entry]
      : records.filter(
          (item): item is Extract<typeof item, { kind: 'evidence_span' }> =>
            item.kind === 'evidence_span' &&
            item.record.sourceRecordId === source.record.id,
        );
  const pages = new Set<number>();
  for (const span of spans) {
    const page = spanPage(span);
    if (page !== null) pages.add(page);
  }
  return [...pages].sort((left, right) => left - right);
}

/**
 * Imported documents have no event time: their only date is the exam date the
 * person confirmed, and the import time is never shown as one. The event-time
 * line becomes `검사일 … · N쪽` (pages omitted when unknown) and moves above the
 * excerpt. Every other record kind is returned unchanged.
 */
function withMedicalDocumentDetails(
  entry: LocalHealthEvidenceRecord,
  records: readonly LocalHealthEvidenceRecord[],
  section: EvidenceSourceDetailSection,
): EvidenceSourceDetailSection {
  const source = documentSource(entry, records);
  if (!source || !section.hero) return section;
  const date = medicalDocumentExamDate(source.record.effectiveAt);
  const pages = citedPages(entry, source, records);
  const pageLabel = t('evidenceValue.fieldLabels.pageNumber');
  return {
    ...section,
    hero: {
      ...section.hero,
      at: undefined,
      atLabel: undefined,
      leadingLine: [
        date === null
          ? t('medicalDocument.citation.examDateUnknown')
          : t('medicalDocument.citation.examDate', { date }),
        ...pages.map(page => t('medicalDocument.citation.page', { page })),
      ].join(' · '),
      // The page now sits in that line, so the separate page row would repeat it.
      consumedLabels: [...section.hero.consumedLabels, pageLabel],
    },
  };
}

/**
 * The detail screen's sections. Model-facing source reads keep using
 * `presentEvidenceSource` unchanged; only this display adds document dates.
 */
export function presentEvidenceSourceForDisplay(
  document: EvidenceSourceDocument,
): readonly EvidenceSourceDetailSection[] {
  const sections = presentEvidenceSource(document);
  if (document.sourceKind !== 'personal_record') return sections;
  return sections.map((section, index) => {
    const entry = document.records[index];
    return entry
      ? withMedicalDocumentDetails(entry, document.records, section)
      : section;
  });
}
