import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportGraphDocumentTool } from '../dailyReportGraphDocumentTool';
import { dailyReportGraphDocumentFacts } from '../dailyReportGraphDocumentFacts';
import { prepareDailyReportFacts } from '../dailyReportPreparedFacts';
import { prepareDailyReportGraphFacts } from '../dailyReportGraphFacts';
import { remapDailyReportSelection } from '../dailyReportRecipientFacts';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { prepareLinkedRows } from '../testSupport/dailyLinkedRows';
import {
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

test('AC10: when an earlier fact is removed for the model, the document quote still points to the right document', async () => {
  const calendar = createDailyReportCalendarWindow({
    localDate: '2035-01-01',
    timeZone: 'UTC',
    requestedAt: '2035-01-01T12:00:00Z',
  });
  if (calendar.status !== 'ready') throw new Error('Missing calendar');
  await withReopenableDatabase(async ({ database }) => {
    await prepareLinkedRows(database);
    const body = 'SHIFTED_DOC_QUOTE_TARGET clinical note content. '.repeat(12);
    await saveSyntheticDocument(
      database,
      syntheticCheckupDocument(undefined, 'Shifted Doc', body),
      '2035-01-01T00:00:00+00:00',
      '2035-01-01T06:00:00.000Z',
    );
    const data = createLocalEvidenceData(database);
    const snapshot = await readDailyReportSnapshot(
      database,
      calendar.context,
      {},
    );
    const provider = new InMemoryFakeLanguageModelProvider({
      capabilities: {
        streaming: false,
        toolCalling: true,
        structuredOutput: true,
      },
    });
    const selected = selectedReportProvider(provider, true);
    const prepared = await prepareDailyReportFacts(
      {
        input: {
          consent: { authorize: async () => 'authorized' },
          now: () => '2035-01-01T12:00:00Z',
          createRunId: () => 'shifted-ordinal',
          data,
          storage: createDailyReportStorage(database),
          deadlineContext: { stage: 'workflow', timedOut: false },
        },
        request: reportRequest(),
        calendar,
        external: undefined,
      },
      snapshot,
      selected,
    );
    const projected = await dailyReportGraphDocumentFacts({
      snapshot,
      day: calendar.context,
      groups: prepared.factSourceIndexes,
      facts: prepared.providerFacts,
      data,
      signal: new AbortController().signal,
    });
    // Simulate removing fact 0 before presenting to the model so all subsequent
    // facts shift down by 1 in ordinal space.
    const graph = prepareDailyReportGraphFacts({
      snapshot,
      prepared: {
        ...prepared,
        facts: prepared.facts.slice(1),
        providerFacts: prepared.providerFacts.slice(1),
      },
      selected,
      excludeDocumentFacts: false,
      facts: projected.facts.slice(1),
      current: () => true,
      reproveAdmittedSources: async () => snapshot,
    });
    if (!graph) throw new Error('Missing graph');
    const canonicalDoc = [...projected.admitted.values()].find(
      r => r.span,
    )!.index;
    const shiftedOrdinals = new Map<number, number>(
      projected.facts.slice(1).map((_, ordinal) => [ordinal + 1, ordinal]),
    );
    const prepare = createDailyReportGraphDocumentTool({
      day: calendar.context,
      groups: prepared.factSourceIndexes,
      admitted: projected.admitted,
      ordinals: shiftedOrdinals,
      seed: graph.evidence,
      data,
      current: () => true,
      reprove: async () => snapshot,
    });
    const result = await prepare({
      operationRunId: 'shifted-ordinal',
      operationKey: 'op-1',
      allowedScope: { sourceKinds: ['personal_record'] },
      maxPayloadBytes: 64_000,
      input: { query: 'Shifted' },
      resultLimit: 4,
      signal: new AbortController().signal,
    });
    expect(result?.continuation?.receipt).toEqual({
      index: canonicalDoc - 1,
      quoteSelectionPending: true,
    });
    expect(result?.continuation?.data).toMatchObject({
      index: canonicalDoc - 1,
    });
    const settled = await result!.continuation!.settle(
      {
        text: JSON.stringify({ ranges: [{ start: 0, end: 24 }] }),
        finishReason: 'complete',
        toolCalls: [],
      },
      new AbortController().signal,
      graph.evidence.initialEvidence,
    );
    expect(settled?.items).toHaveLength(1);
    const remapped = remapDailyReportSelection(
      { indexes: [canonicalDoc - 1] },
      projected.facts.slice(1).map((_, ordinal) => ordinal + 1),
    );
    expect(remapped.indexes).toEqual([canonicalDoc]);
  });
});
