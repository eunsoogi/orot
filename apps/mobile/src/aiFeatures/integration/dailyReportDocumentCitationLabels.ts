import type { EvidenceReference } from '@orot/agent-runtime';
import type { SourceRecord } from '@orot/domain';
import { medicalDocumentLabelParts } from '../../generatedReports/medicalDocumentReportDisplay';
import {
  medicalDocumentExamDate,
  medicalDocumentPage,
} from '../../healthEvidence/medicalDocumentExcerpt';
import { t } from '../../i18n';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';

type Row =
  | { readonly kind: 'document'; readonly record: SourceRecord }
  | {
      readonly kind: 'excerpt';
      readonly parentId: string;
      readonly page: number | null;
    };

async function documentRow(
  source: EvidenceReference,
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
): Promise<Row | undefined> {
  const locator = registry.resolve(source)?.locator as
    Record<string, unknown> | undefined;
  if (
    locator?.kind !== 'daily_report_source' ||
    (locator.source !== 'source_record' && locator.source !== 'evidence_span')
  )
    return;
  const read = await registry.readSource(source, signal);
  if (
    read.status !== 'available' ||
    read.document.sourceKind !== 'personal_record' ||
    read.document.records.length !== 1
  )
    return;
  const entry = read.document.records[0]!;
  if (entry.kind === 'source_record')
    return entry.record.sourceKind === 'medical_document'
      ? { kind: 'document', record: entry.record }
      : undefined;
  if (entry.kind !== 'evidence_span') return;
  return {
    kind: 'excerpt',
    parentId: entry.record.sourceRecordId,
    page:
      medicalDocumentPage(entry.record.locator) ??
      entry.record.pageNumber ??
      null,
  };
}

/**
 * Display only: names each cited imported document, and each excerpt whose
 * document is cited with it, as `title · exam date (or unconfirmed) · page`.
 * The import time is never shown as an exam date. Other sources stay
 * undefined so their numbered link copy is kept, and an excerpt whose document
 * is not among the citations is never named from a guess. A label that would
 * repeat another gets its position. The model input never reads this.
 */
export async function dailyReportDocumentCitationLabels(
  sources: readonly EvidenceReference[],
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
): Promise<readonly (string | undefined)[] | undefined> {
  const rows: (Row | undefined)[] = [];
  for (const source of sources) {
    if (signal.aborted) return undefined;
    rows.push(await documentRow(source, registry, signal));
  }
  const documents = new Map(
    rows.flatMap(row =>
      row?.kind === 'document' ? [[row.record.id, row.record] as const] : [],
    ),
  );
  const parts = rows.map(row => {
    const document =
      row?.kind === 'document'
        ? row.record
        : row && documents.get(row.parentId);
    return document
      ? medicalDocumentLabelParts({
          title: document.title?.trim() ? document.title.trim() : null,
          examDate: medicalDocumentExamDate(document.effectiveAt),
          page: row?.kind === 'excerpt' ? row.page : null,
        }).join(' · ')
      : undefined;
  });
  return parts.map((label, index) =>
    label && parts.some((other, at) => at !== index && other === label)
      ? `${label} · ${t('dailyReport.documentSourceOrdinal', { number: index + 1 })}`
      : label,
  );
}
