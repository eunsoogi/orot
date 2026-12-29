import { createDailyReportIdentity } from '@orot/domain';
import {
  InMemoryFakeLanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportService } from '../dailyReportService';
import {
  prepareReportDatabase,
  reportObservation,
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
import { dailyOfferedTools } from '../testSupport/dailyOfferedReads';
import { dailyReportAtomicSaveConsent } from '../testSupport/dailyReportAtomicSaveConsent';
import { dailySymptomReadFixture } from '../testSupport/dailySymptomReadFixture';

import {
  priorDayObservation,
  toolReply,
} from '../testSupport/dailyReportSharedReadFixture';

afterEach(() => jest.restoreAllMocks());

const sameDaySymptom = {
  ...dailySymptomReadFixture,
  id: 'synthetic-same-day-symptom',
  description: 'Synthetic morning headache.',
};

test('AC1, AC3 & AC6: remote tool-calling model calls two shared reads, rejects out-of-window reads, cites both, and reopens unchanged', async () => {
  await withReopenableDatabase(async connection => {
    const { database } = connection;
    await prepareReportDatabase(database);
    const records = createRecordRepository(database);
    await records.put('symptom_entry', sameDaySymptom);
    await records.put('health_observation', priorDayObservation);

    const requests: LanguageModelRequest[] = [];
    const provider = new InMemoryFakeLanguageModelProvider({
      capabilities: { streaming: false, toolCalling: true },
    });
    let step = 0;
    jest.spyOn(provider, 'generate').mockImplementation(async request => {
      requests.push(request);
      step += 1;
      if (step === 1)
        return toolReply('call-out-of-window', appDataReads.health, {
          topics: ['measurements'],
          window: {
            fromInclusive: '2034-12-31T00:00:00Z',
            toExclusive: '2035-01-01T00:00:00Z',
            timeZone: 'UTC',
          },
        });
      if (step === 2)
        return toolReply('call-health-today', appDataReads.health, {
          topics: ['measurements'],
          detail: 'summary',
        });
      if (step === 3)
        return toolReply('call-personal-out-of-window', appDataReads.personal, {
          query: '2034-12-31 headache',
        });
      if (step === 4)
        return toolReply('call-personal-today', appDataReads.personal, {
          query: 'symptom',
        });
      const indexFor = (wire: LanguageModelRequest, callId: string) => {
        const message = wire.messages.find(
          m => m.role === 'tool' && m.toolCallId === callId,
        );
        if (message?.role !== 'tool')
          throw new Error('Expected checked tool result.');
        const ids = (message.result as { evidenceIds: string[] }).evidenceIds;
        expect(ids).toHaveLength(1);
        const user = wire.messages.find(
          m =>
            m.role === 'user' &&
            typeof m.content === 'string' &&
            m.content.includes('"facts"'),
        );
        if (user?.role !== 'user' || typeof user.content !== 'string')
          throw new Error('Missing Daily facts');
        const { facts } = JSON.parse(user.content) as {
          facts: { index: number; evidenceIds?: string[] }[];
        };
        return facts.find(fact => fact.evidenceIds?.includes(ids[0]!))!.index;
      };
      const healthIndex = indexFor(requests[2]!, 'call-health-today');
      const symptomIndex = indexFor(request, 'call-personal-today');
      return {
        ok: true,
        value: {
          text: JSON.stringify({
            type: 'result',
            value: { indexes: [healthIndex, symptomIndex] },
          }),
          finishReason: 'complete',
          toolCalls: [],
        },
      };
    });

    const { auth, live } = dailyReportAtomicSaveConsent(false, true);
    const service = createDailyReportService({
      database,
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => 'synthetic-remote-shared-tools',
      resolveSelected: async () => selectedReportProvider(provider, true),
      consent: { authorize: auth, ...live },
    });
    const outcome = await service(reportRequest());
    if (outcome.status !== 'completed')
      throw new Error(`Expected completion, got: ${JSON.stringify(outcome)}`);

    expect(requests[0]!.tools?.map(tool => tool.name)).toEqual(
      dailyOfferedTools,
    );
    expect(requests[1]!.messages.at(-1)).toMatchObject({
      role: 'tool',
      toolCallId: 'call-out-of-window',
      result: {
        evidenceIds: [],
        coverage: [
          expect.objectContaining({
            gaps: ['requested_window_outside_daily_report_window'],
            returnedCount: 0,
          }),
        ],
      },
    });
    expect(requests[3]!.messages.at(-1)).toMatchObject({
      role: 'tool',
      toolCallId: 'call-personal-out-of-window',
      result: {
        evidenceIds: [],
        coverage: [
          expect.objectContaining({
            gaps: ['requested_window_outside_daily_report_window'],
            returnedCount: 0,
          }),
        ],
      },
    });
    const citedRefs = outcome.report.observations.flatMap(
      item => item.sourceReferences,
    );
    expect(citedRefs).toContainEqual({
      source: 'health_observation',
      recordId: reportObservation.id,
    });
    expect(citedRefs).toContainEqual({
      source: 'symptom_entry',
      recordId: sameDaySymptom.id,
    });
    expect(citedRefs).not.toContainEqual({
      source: 'health_observation',
      recordId: priorDayObservation.id,
    });

    connection.reopen();
    const reopened = await createDailyReportStorage(connection.database).lookup(
      createDailyReportIdentity('2035-01-01', 'UTC'),
    );
    expect(reopened).toMatchObject({ status: 'saved', report: outcome.report });
  });
});
