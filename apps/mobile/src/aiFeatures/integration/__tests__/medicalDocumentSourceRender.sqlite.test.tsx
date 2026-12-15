// Synthetic data only: records are saved and read back through SQLite.
import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { render, screen } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import { EvidenceSourceSections } from '../EvidenceSourceSections';
import { presentEvidenceSourceForDisplay } from '../medicalDocumentSourcePresentation';

async function savedSpanSections(
  effectiveAt?: string,
  wholePages?: readonly number[],
) {
  return withMigratedConnection(
    createHealthEvidenceTestDatabase(),
    async ({ database }) => {
      const document = syntheticCheckupDocument();
      await saveSyntheticDocument(database, document, effectiveAt);
      const repository = createRecordRepository(database);
      const [span] = makeMedicalDocumentEvidenceSpans(document, 'unused');
      const source = await repository.get('source_record', document.id);
      const saved = await repository.get('evidence_span', span!.id);
      if (!source || !saved)
        throw new Error('Synthetic records were not saved.');
      if (wholePages) {
        const locator = saved.locator;
        if (locator?.kind !== 'document_range')
          throw new Error('Synthetic document range was not saved.');
        return presentEvidenceSourceForDisplay({
          sourceKind: 'personal_record',
          records: [
            { kind: 'source_record', record: source },
            ...wholePages.map((page, index) => ({
              kind: 'evidence_span' as const,
              record: {
                ...saved,
                id: `synthetic-span-${index}`,
                locator: { ...locator, pageNumber: page },
                pageNumber: page,
              },
            })),
          ],
        });
      }
      // The span alone, as when a citation opens one excerpt.
      return presentEvidenceSourceForDisplay({
        sourceKind: 'personal_record',
        records: [
          { kind: 'evidence_span', record: saved },
          { kind: 'source_record', record: source },
        ],
      });
    },
  );
}

test.each([
  ['2035-02-20T00:00:00+09:00', '검사일 2035-02-20 1쪽'],
  [undefined, '검사일 미확인 1쪽'],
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

test.each([
  [[4], '4쪽', undefined],
  [[3, 1, 2], '1–3쪽', '1쪽부터 3쪽까지'],
  [[8, 3, 2, 1, 5, 8, 4], '1–5, 8쪽', '1쪽부터 5쪽까지, 8쪽'],
  [[7, 2, 4], '2, 4, 7쪽', '2쪽, 4쪽, 7쪽'],
  [[], null, undefined],
] as const)(
  'the whole document presents and speaks its cited pages (%j)',
  async (pages, visible, spoken) => {
    const sections = await savedSpanSections(
      '2035-02-20T00:00:00+09:00',
      pages,
    );
    await render(<EvidenceSourceSections sections={sections} />);
    const dateLine = screen.getByTestId('ai-feature-source-leading-line');
    expect(dateLine.props.children).toBe(
      visible ? `검사일 2035-02-20 ${visible}` : '검사일 2035-02-20',
    );
    expect(dateLine.props.accessibilityLabel).toBe(
      spoken ? `검사일 2035-02-20, ${spoken}` : undefined,
    );
  },
);
