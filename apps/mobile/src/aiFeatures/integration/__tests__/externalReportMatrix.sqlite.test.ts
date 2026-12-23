import '../../../../test-support/mocks/memoryDatabase';
import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { createDailyReportIdentity } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { parsePossibilityConversationReport } from '../../../ragConversation/conversationReportTemplate';
import { answer as possibilityAnswer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportService } from '../dailyReportService';
import {
  prepareReportDatabase,
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import {
  committedPatternReader,
  patternQuestion,
  patternTurnId,
  runExternalPattern,
  seedPatternDays,
} from '../testSupport/externalPatternRun';
import {
  returnedEvidence,
  runExternalVisit,
  seedHeartRates,
  type Size,
} from '../testSupport/externalVisitRun';
import { runExternalPossibility } from '../testSupport/externalPossibilityRun';
import {
  createExternalProvider,
  externalProviders,
  type ExternalProvider,
} from '../testSupport/externalProviderAdapters';

connectResponsesAccount();
let network: jest.SpyInstance;
beforeEach(() => {
  network = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Network forbidden in this test'));
});
afterEach(() => {
  expect(network).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

const sizes = ['short', 'dense'] as const;
const cases = externalProviders.flatMap(vendor =>
  sizes.map(size => [vendor, size] as const),
);

async function daily(vendor: ExternalProvider, size: Size) {
  const model = await createExternalProvider(vendor, () =>
    JSON.stringify({ type: 'result', value: { indexes: [0] } }),
  );
  await withReopenableDatabase(async connection => {
    await prepareReportDatabase(connection.database);
    await seedHeartRates(
      createRecordRepository(connection.database),
      '2035-01-01T02:00:00Z',
      size,
    );
    const consent = dailyTestConsent();
    const result = await createDailyReportService({
      database: connection.database,
      resolveSelected: async () =>
        selectedReportProvider(model.provider, true, model.modelId),
      consent,
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => 'external-daily',
    })(reportRequest());
    if (result.status !== 'completed') throw new Error(JSON.stringify(result));
    expect(consent.authorize).toHaveBeenCalledTimes(model.bodies.length);
    connection.reopen();
    expect(
      await createDailyReportStorage(connection.database).lookup(
        createDailyReportIdentity('2035-01-01', 'UTC'),
      ),
    ).toMatchObject({ status: 'saved', report: result.report });
  });
  return model.bodies.length;
}

async function pattern(vendor: ExternalProvider, size: Size) {
  const model = await createExternalProvider(vendor, () =>
    JSON.stringify({
      type: 'result',
      value: { presentation: 'difference-first' },
    }),
  );
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    await seedPatternDays(f.database, size === 'dense' ? 28 : 10);
    const { result, authorize } = await runExternalPattern(f.database, model);
    if (result.status !== 'ready') throw new Error(JSON.stringify(result));
    expect(authorize).toHaveBeenCalledTimes(model.bodies.length);
    // A second connection sees only what the save committed.
    const saved = await createConversationArtifactStorage(
      committedPatternReader(f.sibling),
    ).read(patternTurnId);
    expect(saved).toMatchObject({
      status: 'complete',
      question: patternQuestion,
      modelId: model.modelId,
      citations: expect.arrayContaining([
        expect.objectContaining({ sourceKind: 'personal_record' }),
      ]),
    });
    expect(saved?.answer).toBeTruthy();
  } finally {
    f.close();
  }
  return model.bodies.length;
}

async function possibility(vendor: ExternalProvider, size: Size) {
  const model = await createExternalProvider(vendor, (body, index) => {
    if (!index)
      return {
        id: 'possibility-read',
        name: appDataReads.memory,
        arguments: { query: '기억 내용' },
      };
    return JSON.stringify({
      type: 'result',
      value: {
        answerKind: 'grounded',
        answer: possibilityAnswer,
        supportingEvidenceIds: [returnedEvidence(body)],
      },
    });
  });
  await withReopenableDatabase(async connection => {
    const saved = await runExternalPossibility(
      connection.database,
      model,
      size === 'dense' ? 40 : 1,
    );
    connection.reopen();
    const reopened = await createConversationArtifactStorage(
      connection.database,
    ).read(saved);
    expect(
      parsePossibilityConversationReport(reopened?.answer ?? '')?.sections,
    ).toHaveLength(5);
    expect(reopened).toMatchObject({
      modelId: model.modelId,
      citations: [expect.objectContaining({ sourceKind: 'reviewed_memory' })],
    });
  });
  return model.bodies.length;
}

test.each(cases)(
  'Daily Summary with %s: a %s day is reported, saved and reopened',
  async (vendor, size) => {
    expect(await daily(vendor, size)).toBe(1);
  },
);

test.each(cases)(
  'Visit Questions with %s: a %s period is read, saved and reopened',
  async (vendor, size) => {
    expect(await runExternalVisit(vendor, size)).toBe(2);
  },
);

test.each(cases)(
  'Disease Possibility with %s: a %s memory is read, saved and reopened',
  async (vendor, size) => {
    expect(await possibility(vendor, size)).toBe(2);
  },
);

test.each(cases)(
  'Health Pattern with %s: a %s period is compared, saved and reopened',
  async (vendor, size) => {
    expect(await pattern(vendor, size)).toBe(1);
  },
);
