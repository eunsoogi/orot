// Synthetic data only: records are saved and read back through SQLite.
import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import type { LocalHealthEvidenceRecord } from '../../../healthEvidence/localEvidenceRepository';
import { presentEvidenceSource } from '../evidenceSourcePresentation';
import { presentEvidenceSourceForDisplay } from '../medicalDocumentSourcePresentation';

async function savedRecords(
  effectiveAt?: string,
): Promise<LocalHealthEvidenceRecord[]> {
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
      return [
        { kind: 'source_record', record: source },
        { kind: 'evidence_span', record: saved },
      ];
    },
  );
}

test.each([
  ['2035-02-20T00:00:00+09:00', '검사일 2035-02-20 1쪽'],
  [undefined, '검사일 미확인 1쪽'],
])(
  'a document replaces its event-time line with the exam date and cited page (%s)',
  async (effectiveAt, leadingLine) => {
    const records = await savedRecords(effectiveAt);
    const sections = presentEvidenceSourceForDisplay({
      sourceKind: 'personal_record',
      records,
    });
    for (const section of sections) {
      expect(section.hero).toMatchObject({ leadingLine });
      expect(section.hero?.at).toBeUndefined();
      expect(section.hero?.atLabel).toBeUndefined();
      // The page sits in the date line, so a page row would only repeat it.
      expect(section.hero?.consumedLabels).toContain('페이지');
    }
  },
);

test('other source kinds keep their event time and rows', async () => {
  const [document, span] = await savedRecords('2035-02-20T00:00:00+09:00');
  const lab = {
    kind: 'source_record',
    record: { ...document!.record, sourceKind: 'lab_report' },
  } as LocalHealthEvidenceRecord;
  const [labSource, labSpan] = presentEvidenceSourceForDisplay({
    sourceKind: 'personal_record',
    records: [lab, span!],
  });
  expect(labSource!.hero?.atLabel).toBe('발생 시각');
  expect(labSource!.hero?.leadingLine).toBeUndefined();
  expect(labSpan!.hero?.atLabel).toBe('발생 시각');
  expect(labSpan!.hero?.leadingLine).toBeUndefined();
});

test('model-facing source reads keep the shared presentation unchanged', async () => {
  const records = await savedRecords();
  const text =
    '종합건강검진 결과 (합성 예시)\n공복혈당 101 mg/dL\nLDL 콜레스테롤 162 mg/dL';
  // The whole output, so no display-only row or line can slip in. Unset
  // fields come back as `undefined`, which `toEqual` treats as absent.
  expect(
    presentEvidenceSource({ sourceKind: 'personal_record', records }),
  ).toEqual([
    {
      title: '저장된 출처',
      rows: [
        { label: '출처 유형', value: '의료 문서' },
        { label: '제목', value: 'synthetic-checkup.pdf' },
      ],
      hero: {
        heading: 'synthetic-checkup.pdf',
        atLabel: '발생 시각',
        consumedLabels: ['발생 시각', '제목', '종료 시각'],
      },
    },
    {
      title: '원문 발췌',
      rows: [
        { label: '원문', value: text },
        { label: '페이지', value: '1' },
      ],
      hero: {
        body: text,
        atLabel: '발생 시각',
        consumedLabels: ['발생 시각', '원문', '종료 시각'],
      },
    },
  ]);
});
