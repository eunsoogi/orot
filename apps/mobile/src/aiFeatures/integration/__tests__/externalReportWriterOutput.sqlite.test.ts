import { createDailyReportIdentity } from '@orot/domain';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { visitQuestionToolOffer } from '../../../agent/visitQuestions/visitToolOffer';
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
  syntheticClaudeMaximum,
  syntheticReportAuthorization,
  expectedDefaultReportWire,
  expectProviderReportWriterMaximum,
  expectReportStagesUsingProviderDefault,
} from '../../../providers/testSupport/externalReportWriterTransport';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportService } from '../dailyReportService';
import {
  prepareReportDatabase,
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { encodeDailyGraphResult } from '../testSupport/encodeDailyGraphResult';
import { dailyTestConsent } from '../testSupport/dailyTestConsent';

jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);
afterEach(() => jest.restoreAllMocks());

const listed = visitQuestionToolOffer(true).offered.length;
const unitText = '확인된 관찰을 다음 대화에서 살펴볼 수 있어요. ';

describe.each(externalReportVendors)('%s stock external writer', vendor => {
  test('Daily completes and persists a bounded typed result when the old transmitted cap would stop the wire', async () => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      await prepareReportDatabase(connection.database);
      const content = encodeDailyGraphResult({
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
      const selection = selectedTextProvider(provider, true, modelId);
      const selectedWindow =
        vendor === 'anthropic-api' ? syntheticClaudeMaximum : 64_000;
      const run = createDailyReportService({
        database: connection.database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => 'exact-writer-daily',
        resolveSelected: async () => ({
          ...selection,
          option: { ...selection.option, contextWindowTokens: selectedWindow },
        }),
        consent: dailyTestConsent(outbound.authorize),
      });
      const result = await run(reportRequest());
      expect(observations).toEqual([expectedDefaultReportWire(vendor)]);
      expect(outbound.authorized).toHaveLength(1);
      expectProviderReportWriterMaximum(vendor, outbound.authorized[0]);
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

  test.each(['automatic', 'required', 'correction'] as const)(
    'Visit uses the selected provider default for every approved report phase (%s)',
    async phase => {
      const closedCorrection = phase === 'correction';
      const stored = preparedContext();
      const prepared =
        phase === 'required'
          ? {
              ...stored,
              evidence: {
                ...stored.evidence,
                batch: { items: [], coverage: [], conflicts: [] },
              },
            }
          : stored;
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
              name: 'local-personal-records',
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
            : syntheticLongReport(JSON.stringify(envelope)),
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
        providerOptions: [
          {
            ...option,
            modelId,
            contextWindowTokens: 64_000,
          },
        ],
        recipient: 'synthetic-selected-owner',
        directOverview: true,
        consent: { authorize: outbound.authorize },
      });
      expectReportStagesUsingProviderDefault({
        vendor,
        observations,
        authorized: outbound.authorized,
        phases: [
          {
            offered: listed,
            ...(phase === 'required' && { required: true as const }),
          },
          { offered: listed },
          ...(closedCorrection ? [{ offered: 0 }] : []),
        ],
      });
      expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('ready');
    },
  );
});
