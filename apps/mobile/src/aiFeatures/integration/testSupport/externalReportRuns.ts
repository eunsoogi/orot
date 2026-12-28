import type { PublicWebSearch } from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { parsePossibilityConversationReport } from '../../../ragConversation/conversationReportTemplate';
import { answer as possibilityAnswer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { publicSearchNotice } from '../defaultPublicSearch';
import { prepareReportDatabase } from './dailyReportFailureStageFixtures';
import { runDailySummary } from './dailySummaryRun';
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
import type { SilentPoint } from './silentReply';

/** Creates, saves and reopens one Daily Summary. Returns the request count. */
export async function daily(
  route: ReportRoute,
  size: Size,
  silent?: SilentPoint,
) {
  const { bodies, report, reopened } = await runDailySummary(route, {
    seed: database =>
      seedHeartRates(
        createRecordRepository(database),
        '2035-01-01T02:00:00Z',
        size,
      ),
    silent,
  });
  expect(reopened).toEqual(report);
  return bodies.length;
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
    if (result.status !== 'ready') {
      const kept = await createConversationArtifactStorage(
        committedPatternReader(f.sibling),
      ).read(patternTurnId);
      expect(kept?.status).not.toBe('complete');
      expect(kept?.citations ?? []).toEqual([]);
      throw new Error(JSON.stringify(result));
    }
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
  /** The sections of the reply. */
  sections = possibilityAnswer,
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
      if (body.includes('ready_to_finalize'))
        return JSON.stringify({ decision: 'ready_to_finalize' });
      return JSON.stringify({
        type: 'result',
        value: {
          answerKind: 'grounded',
          answer: sections,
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
    for (const section of Object.values(sections))
      expect(reopened?.answer).toContain(section);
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
