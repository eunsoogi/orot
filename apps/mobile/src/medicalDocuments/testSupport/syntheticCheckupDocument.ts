// Synthetic checkup fixtures only: every name and value is invented for tests.
import { createRecordRepository } from '@orot/storage';
import type { SqlDatabase } from '@orot/storage';
import {
  makeMedicalDocumentEvidenceSpans,
  makeMedicalDocumentSourceRecord,
} from '../medicalDocumentImportRecords';
import type { StagedMedicalDocument } from '../medicalDocumentNativeBridge';

export const SYNTHETIC_IMPORTED_AT = '2035-03-10T09:00:00.000Z';

export function syntheticCheckupDocument(
  id = '00000000-0000-4000-8000-000000000001',
  displayName = 'synthetic-checkup.pdf',
  text = '종합건강검진 결과 (합성 예시)\n공복혈당 101 mg/dL\nLDL 콜레스테롤 162 mg/dL',
): StagedMedicalDocument {
  return {
    id,
    displayName,
    contentHash: `sha256:${id.replace(/-/g, '').padEnd(64, 'a').slice(0, 64)}`,
    sections: [
      {
        id: `${id}-page-1`,
        text,
        pageNumber: 1,
        startOffset: 0,
        endOffset: text.length,
      },
    ],
  };
}

/** Persists through the same record builders as a real import. */
export async function saveSyntheticDocument(
  database: SqlDatabase,
  document: StagedMedicalDocument,
  effectiveAt?: string,
) {
  const repository = createRecordRepository(database);
  const source = makeMedicalDocumentSourceRecord(
    document,
    SYNTHETIC_IMPORTED_AT,
  );
  await repository.transaction(async writer => {
    await writer.put(
      'source_record',
      effectiveAt ? { ...source, effectiveAt } : source,
    );
    for (const span of makeMedicalDocumentEvidenceSpans(
      document,
      SYNTHETIC_IMPORTED_AT,
    ))
      await writer.put(
        'evidence_span',
        effectiveAt ? { ...span, effectiveAt } : span,
      );
  });
  return repository;
}
