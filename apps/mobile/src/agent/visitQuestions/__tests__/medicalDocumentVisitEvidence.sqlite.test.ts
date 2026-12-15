// Visit Questions reads an unreviewed imported checkup document through the
// real SQLite chunk builder. Synthetic data only; the ranker is a pass-through
// stub, so on-device E5 ranking is not exercised here.
import { createRecordRepository, runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createBoundedVisitQuestionChunkBuilder } from '../boundedEvidenceChunks';
import { createVisitQuestionEvidenceAliases } from '../evidenceAliases';
import { searchVisitQuestionEvidence } from '../evidenceSearch';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';

test.each([
  [undefined, 'null', 'unknown'],
  ['2035-02-20T00:00:00+09:00', '"2035-02-20"', 'user_confirmed'],
])(
  'an unreviewed checkup with exam date %s reaches Visit Questions with title and page',
  async (effectiveAt, examDate, examDateStatus) => {
    const { database, close } = createHealthEvidenceTestDatabase();
    try {
      await runMigrations(database);
      const document = syntheticCheckupDocument();
      await saveSyntheticDocument(database, document, effectiveAt);
      const result = await searchVisitQuestionEvidence({
        query: '콜레스테롤',
        maxEvidenceItems: 4,
        sourceKind: 'personal_record',
        repository: createRecordRepository(database),
        rag: {
          index: async () => {},
          search: async (_query, chunks) =>
            chunks.map(chunk => ({
              chunk,
              score: 1,
              lexicalRank: 1,
              vectorRank: 1,
            })),
        },
        buildChunks: createBoundedVisitQuestionChunkBuilder(async () =>
          createLocalEvidenceData(database),
        ),
      });
      const [item] = result.batch.items;
      expect(result.batch.items).toHaveLength(1);
      expect(item).toMatchObject({
        sourceKind: 'personal_record',
        reviewState: 'unreviewed',
        effectiveTime: effectiveAt ?? null,
        locator: { kind: 'document_range', pageNumber: 1 },
      });
      expect(item!.content).toContain('"title":"synthetic-checkup.pdf"');
      expect(item!.content).toContain(`"examDate":${examDate}`);
      expect(item!.content).toContain(`"examDateStatus":"${examDateStatus}"`);
      expect(item!.content).toContain('LDL 콜레스테롤 162 mg/dL');
      // The provider-facing alias step must keep the excerpt, not fail closed.
      const [provided] = createVisitQuestionEvidenceAliases(result.batch).batch
        .items;
      expect(provided!.content).not.toContain(
        'structured evidence unavailable',
      );
      expect(
        JSON.parse(provided!.content.slice('medical_document: '.length)),
      ).toEqual({
        title: 'synthetic-checkup.pdf',
        examDate: JSON.parse(examDate) as unknown,
        examDateStatus,
        importedAt: '2035-03-10T09:00:00.000Z',
        lines: document.sections[0]!.text.split('\n'),
      });
    } finally {
      close();
    }
  },
);
