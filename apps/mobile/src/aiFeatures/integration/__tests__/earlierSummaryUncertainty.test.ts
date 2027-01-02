import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { reference } from '../../../diseaseHypotheses/testSupport/taskTestSupport';
import { referenceOnly } from '../../../diseaseHypotheses/resultValidation';
import { publicSearchNotice } from '../defaultPublicSearch';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { appendEarlierSummary } from '../testSupport/appendEarlierSummary';

test.each([490, 500])(
  'an earlier result keeps its %i-character uncertainty and search notice through a database reopen',
  async length => {
    await withReopenableDatabase(async connection => {
      const registry = new LocalEvidenceReferenceRegistry();
      const alias = referenceOnly(
        registry.add({
          reference,
          content: 'synthetic record',
          validate: async () => true,
          retained: { records: [] },
          readSource: async () => ({
            status: 'available',
            document: { sourceKind: 'personal_record', records: [] },
          }),
        }),
      );
      const uncertainty = '가'.repeat(length);
      const notice = publicSearchNotice('unavailable');
      await appendEarlierSummary({
        storage: createSymptomSummaryStorage(connection.database),
        registry,
        id: 'earlier',
        createdAt: '2035-01-01T00:00:00.000Z',
        analysis: {
          hypotheses: [
            {
              title: '기록',
              summary: '저장된 기록이에요.',
              uncertainty,
              supportingEvidence: [alias],
              contraryEvidence: [],
              missingData: [notice],
            },
          ],
        },
      });
      connection.reopen();
      const restored = await createSymptomSummaryStorage(
        connection.database,
      ).read('earlier');
      expect(restored?.analysis.hypotheses[0]).toMatchObject({
        uncertainty,
        missingData: [notice],
      });
    });
  },
);
