import {
  createDailyReportIdentity,
  type DailyReportSourceCoverage,
} from '@orot/domain';
import { toolCallingModel } from '../testSupport/toolCallingModel';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import {
  reportObservation,
  reportRequest,
  reportService,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { dailyArtifactFixture } from '../../routes/overview/testSupport/overviewDailyArtifactTestFixture';
import { createConversationToolBundle } from '../conversationToolBundle';

test('the current report tool returns the visible saved report within the existing artifact scope', async () => {
  const identity = createDailyReportIdentity('2035-01-01', 'Asia/Seoul');
  const f = await dailyArtifactFixture(':memory:', identity);
  const currentDay = jest
    .spyOn(today, 'todayIdentity')
    .mockReturnValue(identity);
  try {
    await reportService(
      f.database,
      f.model,
    )({
      ...reportRequest(),
      timeZone: identity.timeZone,
    });
    const initial = await f.reportStorage.lookup(identity);
    if (initial.status !== 'saved' || !initial.report.observations[0])
      throw new Error(
        'Expected a real saved report with linked source evidence.',
      );

    const coverageFailure: DailyReportSourceCoverage = {
      source: 'system_calendar',
      status: 'failed',
      lastAttemptAt: initial.report.generatedAt,
      limitationCodes: ['source_query_failed'],
    };
    const coverage = [
      ...initial.report.coverage.filter(
        item => item.source !== coverageFailure.source,
      ),
      coverageFailure,
    ];
    const visibleClaim = 'Synthetic takeaway shown on Overview';
    const hiddenObservation =
      'Synthetic observation hidden by focused presentation';
    const linked = initial.report.observations[0];
    // Save a focused revision with an unrelated failed source and one real local link.
    expect(
      await f.reportStorage.save({
        runId: 'synthetic-focused-report',
        mode: { kind: 'revise', expectedRunId: initial.runId },
        context: {
          ...initial.context,
          sourceSnapshot: { ...initial.context.sourceSnapshot, coverage },
        },
        result: {
          status: 'completed',
          report: {
            ...initial.report,
            coverage,
            focusedPresentation: true,
            observations: [{ ...linked, text: hiddenObservation }],
            supportedContext: [
              { ...linked, text: visibleClaim, focus: 'takeaway' },
            ],
            followUpQuestions: ['Synthetic follow-up question '.repeat(30)],
          },
        },
        lineage: initial.lineage,
      }),
    ).toEqual({ status: 'saved' });
    const saved = await f.reportStorage.lookup(identity);
    if (saved.status !== 'saved') throw new Error('Missing focused revision.');

    const signal = new AbortController().signal;
    const tool = createConversationToolBundle({
      selected: toolCallingModel,
      data: f.data,
      registry: f.registry,
      observer: { inputOrigin: 'composer' },
      researchInputs: createResearchInputTracker(f.registry),
      publicSearchSucceeded: false,
      overviewDailyReport: f.services.dailyReport,
      preparationOwner: { operationRunId: 'owned', signal },
      captureOverviewDailyReportProtection: () => ({
        isActive: () => true,
        protectedDataAvailable: async () => true,
      }),
    }).tools.find(candidate => candidate.id === 'local-generated-artifacts')!;
    const lookup = jest.spyOn(f.services.dailyReport, 'lookup');
    const request = {
      input: { query: 'current saved report', view: 'overview_daily_report' },
      signal,
      operationRunId: 'owned',
      operationKey: 'daily-overview',
      maxPayloadBytes: 4096,
      resultLimit: 1,
    };
    expect(
      await tool.search({
        ...request,
        allowedScope: { sourceKinds: ['personal_record'] },
      }),
    ).toMatchObject({ items: [] });
    expect(lookup).not.toHaveBeenCalled();

    const read = await tool.search({
      ...request,
      executionLimits: 'unbounded',
      allowedScope: { sourceKinds: ['generated_artifact'] },
    });
    if ('status' in read) throw new Error('Expected the exact saved report.');
    expect(read.items).toHaveLength(1);
    const content = read.items[0]!.content;
    const expected = dailyReportPresentation(saved);
    expect(expected.sections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ content: visibleClaim }),
        expect.objectContaining({ title: '확인이 필요한 자료' }),
      ]),
    );
    expect(JSON.parse(content)).toMatchObject({
      reportDate: identity.localDate,
      sections: expected.sections.map(({ title, content: summary }) => ({
        title,
        summary,
        supportingSources: [],
        contrarySources: [],
      })),
    });
    const bounded = await tool.search({
      ...request,
      maxPayloadBytes: 2048,
      allowedScope: { sourceKinds: ['generated_artifact'] },
    });
    if ('status' in bounded) throw new Error('Expected metadata fallback.');
    expect(bounded.items).toHaveLength(1);
    const compact = bounded.items[0]!.content;
    expect(JSON.parse(compact)).toMatchObject({
      reportDate: identity.localDate,
      excerptTruncated: true,
    });
    expect(JSON.parse(compact)).not.toHaveProperty('sections');
    for (const payload of [content, compact]) {
      expect(JSON.parse(payload)).not.toHaveProperty('timeZone');
      expect(JSON.parse(payload)).not.toHaveProperty('identity');
      expect(payload).not.toContain(identity.timeZone);
      expect(payload).not.toContain(identity.key);
      expect(payload).not.toContain(saved.runId);
      expect(payload).not.toContain(hiddenObservation);
      expect(payload).not.toContain(reportObservation.id);
      expect(payload).not.toContain('source_query_failed');
      expect(payload).not.toContain(expected.introduction);
    }
  } finally {
    currentDay.mockRestore();
    f.close();
  }
});
