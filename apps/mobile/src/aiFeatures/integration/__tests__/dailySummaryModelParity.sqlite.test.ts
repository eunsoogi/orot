import type { LanguageModelRequest } from '@orot/model-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { linkCalls, linkedWorkoutId } from '../testSupport/dailyLinkedRows';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { runDailySummaryParityCase } from '../testSupport/dailySummaryParityFixture';

afterEach(() => jest.restoreAllMocks());

test('AC1, AC2, AC5, AC8 & AC11: on-device and cloud (v3 grant) offer identical tools, results, document quote, and AI interpretation without per-report prompts', async () => {
  const docTitle = 'DOC_TITLE_MARKER_PARITY';
  const docBody = 'DOC_BODY_MARKER_PARITY clinical excerpt text. '.repeat(12);
  const local = await runDailySummaryParityCase({
    remote: false,
    extended: true,
    docTitle,
    docBody,
  });
  const cloud = await runDailySummaryParityCase({
    remote: true,
    extended: true,
    docTitle,
    docBody,
  });
  expect(local.ask).not.toHaveBeenCalled();
  expect(cloud.ask).not.toHaveBeenCalled();
  expect(local.outcome).toMatchObject({ status: 'completed' });
  expect(cloud.outcome).toMatchObject({ status: 'completed' });
  expect(local.requests[0]!.tools).toEqual(cloud.requests[0]!.tools);
  const toolResults = (reqs: readonly LanguageModelRequest[]) =>
    reqs
      .at(-1)!
      .messages.filter(m => m.role === 'tool')
      .map(m => m.result);
  expect(toolResults(cloud.requests)).toEqual(toolResults(local.requests));
  for (const run of [local, cloud]) {
    if (run.outcome.status !== 'completed') throw new Error('Missing report');
    expect(run.outcome.report.supportedContext).toContainEqual({
      section: 'model',
      text: expect.stringContaining('심박을 측정한 시각'),
      sourceReferences: [
        { source: 'health_observation', recordId: reportObservation.id },
        { source: 'health_observation', recordId: linkedWorkoutId },
      ],
    });
    expect(
      run.outcome.report.observations.flatMap(o => o.sourceReferences),
    ).toContainEqual(expect.objectContaining({ source: 'evidence_span' }));
    expect(run.reopened).toMatchObject({
      status: 'saved',
      report: run.outcome.report,
    });
    expect(JSON.stringify(run.outcome.report)).not.toMatch(
      /private (answer|question|summary|research)/,
    );
  }
});

test('AC4: real consent check with older v2 grant leaks zero markers or IDs; v3 grant returns linked results', async () => {
  const docTitle = 'DOC_TITLE_V2_BLOCK_MARKER';
  const docBody = 'DOC_BODY_V2_BLOCK_MARKER clinical excerpt. '.repeat(12);
  const legacy = await runDailySummaryParityCase({
    remote: true,
    extended: false,
    docTitle,
    docBody,
    sequence: [...linkCalls, appDataReads.documents],
  });
  expect(legacy.outcome.status).toBe('completed');
  const wire = JSON.stringify(legacy.requests);
  expect(wire).not.toContain(docTitle);
  expect(wire).not.toContain('DOC_BODY_V2_BLOCK_MARKER');
  expect(wire).not.toContain(legacy.memoryId);
  expect(wire).not.toMatch(/private (answer|question|summary|research)/);
  expect(wire).not.toContain('linkedAt');
  const toolMessages = legacy.requests
    .at(-1)!
    .messages.filter(m => m.role === 'tool');
  expect(toolMessages).toHaveLength(7);
  for (const msg of toolMessages)
    expect(msg.result).toMatchObject({ status: 'outside_consent' });

  const upgraded = await runDailySummaryParityCase({
    remote: true,
    extended: true,
    docTitle,
    docBody,
  });
  expect(upgraded.outcome.status).toBe('completed');
  expect(JSON.stringify(upgraded.requests)).toContain('linkedAt');
  expect(JSON.stringify(upgraded.requests)).toContain(
    'DOC_BODY_V2_BLOCK_MARKER',
  );
});

test('save boundary blocks persistence when linked memory is deleted or cloud consent is withdrawn before save', async () => {
  const deleted = await runDailySummaryParityCase({
    remote: true,
    extended: true,
    docTitle: 'Delete Check',
    docBody: 'DELETE_CHECK_EXCERPT text. '.repeat(12),
    mutateAfterLinks: async (memories, memoryId) => {
      await memories.tombstone(memoryId);
    },
  });
  expect(deleted.outcome).toMatchObject({
    status: 'failed',
    code: 'source_unconfirmed_after_dispatch',
  });
  expect(deleted.reopened.status).toBe('missing');

  const revoked = await runDailySummaryParityCase({
    remote: true,
    extended: true,
    docTitle: 'Revoke Check',
    docBody: 'REVOKE_CHECK_EXCERPT text. '.repeat(12),
    mutateAfterLinks: async (_memories, _memoryId, revoke) => {
      revoke();
    },
  });
  expect(revoked.outcome).toMatchObject({
    status: 'failed',
    code: 'consent_required',
  });
  expect(revoked.reopened.status).toBe('missing');
});
