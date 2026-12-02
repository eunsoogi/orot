import { stableJson } from '../src/aiFeatures/integration/evidenceUtils';
import type { RecordRepository } from '@orot/storage';
import type { MedicalDocumentSourceRecord } from '../src/medicalDocuments/medicalDocumentImportService';

const documents: MedicalDocumentSourceRecord[] = Array.from(
  { length: 4 },
  (_, index) => ({
    id: `synthetic-navigation-document-${index}`,
    sourceKind: 'medical_document',
    title: `Synthetic navigation document ${index}`,
    ingestedAt: `2026-11-0${5 - index}T00:00:00Z`,
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  }),
);

// The catalog needs enough mixed tiles to scroll. Native import reconciles all
// saved IDs as UUIDs before presenting Photos, even for rows without originals.
const catalogDocuments: MedicalDocumentSourceRecord[] = Array.from(
  { length: 36 },
  (_, index) => ({
    id: `0c08925e-6aca-4402-9ba4-${String(index).padStart(12, '0')}`,
    sourceKind: 'medical_document',
    title: `Synthetic catalog ${index}.${index % 2 === 0 ? 'jpg' : 'pdf'}`,
    ingestedAt: new Date(Date.UTC(2026, 10, 28 - index)).toISOString(),
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  }),
);

/** A selected test entry seeds local records, not files, to isolate UIKit navigation from system-picker readiness. */
export async function prepareSavedDocumentNavigation(
  settings: Record<string, unknown> | undefined,
  repository: () => Promise<RecordRepository>,
): Promise<void> {
  if (
    settings?.OROT_TEST_PROFILE !== 'core' ||
    settings.OROT_E2E_PROBE !== 'medical-document-import' ||
    (settings.OROT_TEST_SAVED_DOCUMENT_NAVIGATION !== 'synthetic' &&
      settings.OROT_TEST_SAVED_DOCUMENT_NAVIGATION !== 'catalog')
  )
    return;
  const records = await repository();
  const selected =
    settings.OROT_TEST_SAVED_DOCUMENT_NAVIGATION === 'catalog'
      ? catalogDocuments
      : documents;
  // Schema decoding may reorder keys; compare canonical content and never overwrite a conflicting row.
  for (const document of selected) {
    const existing = await records.get('source_record', document.id);
    if (existing && stableJson(existing) !== stableJson(document))
      throw new Error('Reserved synthetic navigation record already exists');
    if (!existing) await records.put('source_record', document);
  }
}
