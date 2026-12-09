// Synthetic data only: records are saved and read back through SQLite.
import { render, screen } from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/localEvidenceTestSupport';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import { EvidenceSourceSections } from '../EvidenceSourceSections';
import { presentEvidenceSourceForDisplay } from '../medicalDocumentSourcePresentation';

async function savedSpanSections(effectiveAt?: string) {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const document = syntheticCheckupDocument();
    await saveSyntheticDocument(database, document, effectiveAt);
    const repository = createRecordRepository(database);
    const [span] = makeMedicalDocumentEvidenceSpans(document, 'unused');
    const source = await repository.get('source_record', document.id);
    const saved = await repository.get('evidence_span', span!.id);
    if (!source || !saved) throw new Error('Synthetic records were not saved.');
    // The span alone, as when a citation opens one excerpt.
    return presentEvidenceSourceForDisplay({
      sourceKind: 'personal_record',
      records: [
        { kind: 'evidence_span', record: saved },
        { kind: 'source_record', record: source },
      ],
    });
  } finally {
    close();
  }
}

test.each([
  ['2035-02-20T00:00:00+09:00', '검사일 2035-02-20 · 1쪽'],
  [undefined, '검사일 미확인 · 1쪽'],
])(
  'the excerpt detail shows one exam-date line, not an event time or page row (%s)',
  async (effectiveAt, line) => {
    const sections = await savedSpanSections(effectiveAt);
    await render(<EvidenceSourceSections sections={sections} />);
    expect(
      screen.getByTestId('ai-feature-source-leading-line'),
    ).toHaveTextContent(line);
    expect(screen.queryByText(/발생 시각/)).toBeNull();
    expect(screen.queryByText('페이지')).toBeNull();
  },
);
