import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { reference } from '../../../diseaseHypotheses/testSupport/taskTestSupport';
import { referenceOnly } from '../../../diseaseHypotheses/resultValidation';
import { annotatePublicSearchLimit } from '../defaultPublicSearch';
import { createSymptomSummaryPersistence } from '../symptomSummaryPersistence';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../testSupport/featureServiceFixtures';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';

test.each([490, 500])(
  'preserves a %i-character uncertainty through failed save, retry and database reopen',
  async length => {
    await withReopenableDatabase(async connection => {
      const store = createSymptomSummaryStorage(connection.database);
      await store.list();
      const registry = new LocalEvidenceReferenceRegistry();
      const alias = referenceOnly(
        registry.add({
          reference,
          content: 'synthetic record',
          validate: async () => true,
          readSource: async () => ({
            status: 'available',
            document: { sourceKind: 'personal_record', records: [] },
          }),
        }),
      );
      const persistence = createSymptomSummaryPersistence({
        registry,
        data: async () => localData([]).data,
        storage: async () => store,
      });
      const original = '가'.repeat(length);
      const result = annotatePublicSearchLimit(
        {
          status: 'workflow',
          result: {
            status: 'result',
            value: {
              hypotheses: [
                {
                  title: '기록',
                  summary: '저장된 기록이에요.',
                  uncertainty: original,
                  supportingEvidence: [alias],
                  contraryEvidence: [],
                  missingData: [],
                },
              ],
            },
            citations: [alias],
            coverage: [],
            checkpoint: { evidenceReferences: [alias] } as never,
          },
        },
        { status: 'unavailable' },
      );
      if (result.status !== 'workflow' || result.result.status !== 'result')
        throw new Error('Expected result');
      await connection.database.execute(
        "CREATE TRIGGER test_search_failure BEFORE INSERT ON symptom_summary_runs BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END",
      );
      const first = await persistence.save(
        result,
        publicEvidenceFixture().selected,
        'search-limit',
        new AbortController().signal,
        '2035-01-01T00:00:00.000Z',
      );
      if (first.status !== 'workflow' || first.result.status !== 'result')
        throw new Error('Expected result');
      expect(first.result.value.savedSummary).toEqual({ status: 'failed' });
      await connection.database.execute('DROP TRIGGER test_search_failure');
      const retried = await persistence.history.retrySave!();
      expect(retried?.savedSummary?.status).toBe('saved');
      connection.reopen();
      const restored = await createSymptomSummaryStorage(
        connection.database,
      ).read('2035-01-01T00:00:00.000Z-search-limit');
      expect(restored?.analysis.hypotheses[0]?.uncertainty).toBe(original);
      expect(restored?.analysis.hypotheses[0]?.missingData).toContain(
        '공개 웹검색을 사용할 수 없어 검색 결과를 반영하지 못했어요.',
      );
    });
  },
);
