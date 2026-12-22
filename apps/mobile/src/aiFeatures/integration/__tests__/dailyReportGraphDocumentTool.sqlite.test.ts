import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportSnapshotRefresh } from '../dailyReportSnapshotRefresh';
import { prepareDailyReportFacts } from '../dailyReportPreparedFacts';
import { dailyReportGraphDocumentFacts } from '../dailyReportGraphDocumentFacts';
import { prepareDailyReportGraphFacts } from '../dailyReportGraphFacts';
import { bindDailyReportGraphDocumentTool } from '../dailyReportGraphDocumentTool';
import {
  reportProvider,
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { offerDailyReportTools } from '../dailyReportToolOffer';

test('the shared document tool releases only a one-use protected quote after the metadata read', async () => {
  await withReopenableDatabase(async ({ database }) => {
    const preview = 'A'.repeat(500);
    const quote = 'Synthetic supplementary note.';
    await saveSyntheticDocument(
      database,
      syntheticCheckupDocument(
        undefined,
        'Synthetic Daily document',
        preview + quote,
      ),
      '2035-01-01T00:00:00+00:00',
      '2035-01-01T06:00:00.000Z',
    );
    const day = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00Z',
    });
    if (day.status !== 'ready') throw new Error('Missing day');
    const snapshot = await readDailyReportSnapshot(database, day.context, {});
    const selected = selectedReportProvider(reportProvider());
    const data = createLocalEvidenceData(database);
    const request = reportRequest();
    const input = {
      data,
      storage: createDailyReportStorage(database),
      consent: { authorize: async () => 'authorized' as const },
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => 'quote-run',
      deadlineContext: { stage: 'workflow' as const, timedOut: false },
    };
    const prepared = await prepareDailyReportFacts(
      { input, request, calendar: day, external: undefined },
      snapshot,
      selected,
    );
    const local = await dailyReportGraphDocumentFacts({
      snapshot,
      day: day.context,
      groups: prepared.factSourceIndexes,
      facts: prepared.providerFacts,
      data,
      signal: request.signal,
    });
    expect(JSON.stringify(local.facts)).not.toContain(preview);
    const refresh = createDailyReportSnapshotRefresh(
      database,
      snapshot,
      day.context,
      {},
    );
    const graph = prepareDailyReportGraphFacts({
      snapshot,
      prepared,
      selected,
      localFacts: local.facts,
      current: () => true,
      reproveAdmittedSources: refresh,
    });
    if (!graph) throw new Error('Missing seed');
    const definition = offerDailyReportTools({
      toolCalling: true,
      onDevice: true,
      remoteProcessing: false,
    }).definitions.find(tool => tool.name === appDataReads.documents)!;
    const bound = bindDailyReportGraphDocumentTool(
      {
        day: day.context,
        groups: prepared.factSourceIndexes,
        admitted: local.admitted,
        seed: graph.evidence,
        data,
        current: () => true,
        reprove: refresh,
      },
      definition,
    );
    const outcome = await bound.tool.search({
      operationRunId: 'quote-run',
      operationKey: 'tool-1',
      input: { query: 'document' },
      allowedScope: { sourceKinds: ['personal_record'] },
      resultLimit: 8,
      maxPayloadBytes: 65536,
      signal: request.signal,
    });
    if ('status' in outcome) throw new Error('Missing read');
    expect(JSON.stringify(outcome)).not.toContain(quote);
    const params = {
      operationKey: 'tool-1',
      toolId: bound.tool.id,
      checkedBatch: outcome,
      signal: request.signal,
    };
    const plan = bound.takeContinuation(params);
    if (!plan || 'status' in plan) throw new Error('Missing protected quote');
    expect(bound.takeContinuation(params)).toEqual({
      status: 'stale_evidence',
    });
    const result = await plan.settle(
      {
        text: JSON.stringify({
          ranges: [
            { start: preview.length, end: preview.length + quote.length },
          ],
        }),
        toolCalls: [],
        finishReason: 'complete',
      },
      request.signal,
      graph.evidence.initialEvidence,
    );
    expect(result?.items).toHaveLength(1);
    const item = result!.items[0]!;
    expect(item.content).toContain(quote);
    expect(item.content).not.toContain(preview);
    expect(
      graph.evidence.sourcesByAlias
        .get(item.evidenceId)
        ?.map(row => row.source)
        .sort(),
    ).toEqual(['evidence_span', 'source_record']);
  });
});
