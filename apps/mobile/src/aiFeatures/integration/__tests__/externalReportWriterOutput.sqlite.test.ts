import { createDailyReportIdentity } from '@orot/domain';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { runVisitQuestionWorkflow } from '../../../agent/visitQuestions/workflow';
import {
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import {
  externalReportTransport,
  externalReportVendors,
  syntheticLongReport,
  syntheticReportAuthorization,
  expectedDefaultReportWire,
  expectNoReportWriterMaximum,
  expectReportReadAndWriter,
} from '../../../providers/testSupport/externalReportWriterTransport';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportService } from '../dailyReportService';
import {
  prepareReportDatabase,
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);
afterEach(() => jest.restoreAllMocks());

const unitText = '확인된 관찰을 다음 대화에서 살펴볼 수 있어요. ';

describe.each(externalReportVendors)('%s stock external writer', vendor => {
  test('Daily completes and persists a bounded typed result when the old transmitted cap would stop the wire', async () => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      await prepareReportDatabase(connection.database);
      const content = JSON.stringify({
        indexes: [0],
        analysis: Array.from({ length: 4 }, () => ({
          kind: 'interpretation',
          text: unitText.repeat(25),
          evidenceIndexes: [0],
        })),
      });
      expect(content.length).toBeGreaterThan(2000);
      const outbound = syntheticReportAuthorization();
      const { provider, modelId, observations } = externalReportTransport(
        vendor,
        [syntheticLongReport(content)],
      );
      const run = createDailyReportService({
        database: connection.database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => 'exact-writer-daily',
        resolveSelected: async () =>
          selectedTextProvider(provider, true, modelId),
        consent: { authorize: outbound.authorize },
      });
      const result = await run(reportRequest());
      expect(observations).toEqual([expectedDefaultReportWire(vendor)]);
      expect(outbound.authorized).toHaveLength(1);
      expectNoReportWriterMaximum(outbound.authorized[0]);
      expect(result.status).toBe('completed');
      const saved = await createDailyReportStorage(connection.database).lookup(
        createDailyReportIdentity('2035-01-01', 'UTC'),
      );
      expect(saved).toMatchObject({
        status: 'saved',
        runId: 'exact-writer-daily',
      });
      if (saved.status !== 'saved')
        throw new Error('Expected saved Daily report.');
      expect(JSON.stringify(saved)).toContain(reportObservation.id);
    } finally {
      connection.close();
    }
  });

  test.each([false, true])(
    'Visit keeps read-capable calls bounded and only a closed correction uses the provider default (%s)',
    async closedCorrection => {
      const prepared = preparedContext();
      const envelope = JSON.parse(
        successfulOutputs(
          prepared.initialEvidence,
          prepared.supplementalEvidence,
          prepared.evidence.batch,
        )[1]!,
      );
      for (const question of envelope.value.questions) {
        question.rationale += ' ' + unitText.repeat(14);
      }
      const { provider, modelId, observations } = externalReportTransport(
        vendor,
        [
          {
            tool: {
              id: 'owned-visit-read',
              name: 'visit-question-personal-record-search',
              arguments: { query: '최근 합성 검사 결과' },
            },
          },
          closedCorrection
            ? {
                text: JSON.stringify({
                  type: 'result',
                  value: {
                    status: 'needs_clarification',
                    message: '진료 목표를 알려 주시겠어요?',
                  },
                  citations: [],
                }),
                units: 100,
              }
            : { text: JSON.stringify(envelope), units: 100 },
          ...(closedCorrection
            ? [syntheticLongReport(JSON.stringify(envelope))]
            : []),
        ],
      );
      const { selection, option } = selectedOption(provider);
      const outbound = syntheticReportAuthorization();
      const result = await runVisitQuestionWorkflow({
        prepared,
        selection: { ...selection, modelId },
        providerOptions: [{ ...option, modelId, contextWindowTokens: 64000 }],
        recipient: 'synthetic-selected-owner',
        directOverview: true,
        consent: { authorize: outbound.authorize },
      });
      expectReportReadAndWriter({
        vendor,
        observations,
        authorized: outbound.authorized,
        max: 1024,
        offered: 2,
        closedCorrection,
      });
      expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('ready');
    },
  );
});
