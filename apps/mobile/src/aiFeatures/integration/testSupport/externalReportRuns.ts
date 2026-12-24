import { createDailyReportIdentity } from '@orot/domain';
import type { PublicWebSearch } from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { parsePossibilityConversationReport } from '../../../ragConversation/conversationReportTemplate';
import { answer as possibilityAnswer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportService } from '../dailyReportService';
import { publicSearchNotice } from '../defaultPublicSearch';
import {
  prepareReportDatabase,
  reportRequest,
  selectedReportProvider,
} from './dailyReportFailureStageFixtures';
import { dailyTestConsent } from './dailyTestConsent';
import {
  committedPatternReader,
  patternQuestion,
  patternTurnId,
  runExternalPattern,
  seedPatternDays,
} from './externalPatternRun';
import {
  returnedEvidence,
  seedHeartRates,
  type Size,
} from './externalVisitRun';
import { runExternalPossibility } from './externalPossibilityRun';
import { createReportModel, type ReportRoute } from './reportRoutes';
import { stopControl, type SilentPoint } from './silentReply';

/** Creates, saves and reopens one Daily Summary. Returns the request count. */
export async function daily(
  route: ReportRoute,
  size: Size,
  silent?: SilentPoint,
) {
  const model = await createReportModel(
    route,
    () => JSON.stringify({ type: 'result', value: { indexes: [0] } }),
    silent,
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
        selectedReportProvider(model.provider, model.remote, model.modelId),
      consent,
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => 'external-daily',
    })(reportRequest(stopControl().signal));
    if (result.status !== 'completed') throw new Error(JSON.stringify(result));
    expect(consent.authorize).toHaveBeenCalledTimes(
      model.approvals(model.bodies.length),
    );
    connection.reopen();
    expect(
      await createDailyReportStorage(connection.database).lookup(
        createDailyReportIdentity('2035-01-01', 'UTC'),
      ),
    ).toMatchObject({ status: 'saved', report: result.report });
  });
  return model.bodies.length;
}

export async function pattern(
  route: ReportRoute,
  size: Size,
  silent?: SilentPoint,
) {
  const model = await createReportModel(
    route,
    () =>
      JSON.stringify({
        type: 'result',
        value: { presentation: 'difference-first' },
      }),
    silent,
  );
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    await seedPatternDays(f.database, size === 'dense' ? 28 : 10);
    const { result, authorize } = await runExternalPattern(f.database, model);
    if (result.status !== 'ready') throw new Error(JSON.stringify(result));
    expect(authorize).toHaveBeenCalledTimes(
      model.approvals(model.bodies.length),
    );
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

export async function possibility(
  route: ReportRoute,
  size: Size,
  silent?: SilentPoint,
  search?: PublicWebSearch,
) {
  const model = await createReportModel(
    route,
    (body, index) => {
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
          supportingEvidenceIds: [
            returnedEvidence(body),
            ...(search ? ['web-result-1'] : []),
          ],
        },
      });
    },
    silent,
  );
  await withReopenableDatabase(async connection => {
    const saved = await runExternalPossibility(
      connection.database,
      model,
      size === 'dense' ? 40 : 1,
      search,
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
      citations: [
        expect.objectContaining({ sourceKind: 'reviewed_memory' }),
        ...(search
          ? [expect.objectContaining({ sourceKind: 'external_medical' })]
          : []),
      ],
    });
    if (search)
      expect(reopened?.answer).not.toContain(publicSearchNotice('unavailable'));
  });
  return model.bodies.length;
}
