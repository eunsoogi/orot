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

function citedPages(
  source: SourceRecordEntry,
  records: readonly LocalHealthEvidenceRecord[],
): number[] {
  const pages = new Set<number>();
  for (const item of records) {
    if (
      item.kind !== 'evidence_span' ||
      item.record.sourceRecordId !== source.record.id
    )
      continue;
    const page =
      medicalDocumentPage(item.record.locator) ?? item.record.pageNumber;
    if (page !== undefined && page !== null) pages.add(page);
  }
  return [...pages].sort((left, right) => left - right);
}

/**
 * Imported documents have no event time: their only date is the exam date the
 * person confirmed, and the import time is never shown as one. Shows that date
 * (or that it is unknown) and, on the source, the cited pages. Every other
 * record kind is returned unchanged.
 */
function withMedicalDocumentDetails(
  entry: LocalHealthEvidenceRecord,
  records: readonly LocalHealthEvidenceRecord[],
  section: EvidenceSourceDetailSection,
): EvidenceSourceDetailSection {
  const source = documentSource(entry, records);
  if (!source || !section.hero) return section;
  const date = medicalDocumentExamDate(source.record.effectiveAt);
  const hero = {
    ...section.hero,
    at: date ?? t('medicalDocument.examDate.unknown'),
    atLabel: t('medicalDocument.examDate.label'),
  };
  if (entry.kind !== 'source_record') return { ...section, hero };
  const pages = citedPages(source, records);
  return {
    ...section,
    hero,
    rows: pages.length
      ? [
          ...section.rows,
          {
            label: t('evidenceValue.fieldLabels.pageNumber'),
            value: pages
              .map(page => t('medicalDocument.citation.page', { page }))
              .join(', '),
          },
        ]
      : section.rows,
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
