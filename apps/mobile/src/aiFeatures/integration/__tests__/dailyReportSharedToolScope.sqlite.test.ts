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
import { dailyReportAtomicSaveConsent } from '../testSupport/dailyReportAtomicSaveConsent';

import {
  priorDayObservation,
  toolReply,
} from '../testSupport/dailyReportSharedReadFixture';
import { materialConceptWord } from '../materialWords';

afterEach(() => jest.restoreAllMocks());

test('an overlapping narrow health lookup preserves whole-fact sources and states its observed scope', async () => {
  await withReopenableDatabase(async connection => {
    const { database } = connection;
    await prepareReportDatabase(database);
    const records = createRecordRepository(database);
    const expected = [reportObservation.id];
    for (const hour of ['02', '03']) {
      const at = '2035-01-01T' + hour + ':00:00Z';
      const id = 'synthetic-same-source-' + hour;
      expected.push(id);
      await records.put('health_observation', {
        ...reportObservation,
        id,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
      });
    }
    await records.put('health_observation', priorDayObservation);
    const provider = new InMemoryFakeLanguageModelProvider({
      capabilities: { streaming: false, toolCalling: true },
    });
    const windows = [
      {
        fromInclusive: '2035-01-01T02:00:00Z',
        toExclusive: '2035-01-01T03:00:00Z',
      },
      {
        fromInclusive: '2035-01-01T02:00:00.000001Z',
        toExclusive: '2035-01-01T03:00:00Z',
      },
      {
        fromInclusive: '2035-01-01T00:00:00Z',
        toExclusive: '2035-01-02T00:00:00Z',
      },
    ];
    const wires: LanguageModelRequest[] = [];
    let ordinal = -1;
    jest.spyOn(provider, 'generate').mockImplementation(async wire => {
      wires.push(wire);
      const user = wire.messages.find(
        m =>
          m.role === 'user' &&
          typeof m.content === 'string' &&
          m.content.includes('"facts"'),
      );
      if (user?.role !== 'user' || typeof user.content !== 'string')
        throw new Error('Missing Daily facts.');
      const facts = JSON.parse(user.content).facts as {
        index: number;
        text: string;
        evidenceIds: string[];
      }[];
      if (wires.length === 1)
        ordinal =
          facts.find(
            fact =>
              fact.text.includes(materialConceptWord('heart_rate')) &&
              fact.evidenceIds.length,
          )?.index ?? -1;
      const next = windows[wires.length - 1];
      if (next)
        return toolReply('scope-' + wires.length, appDataReads.health, {
          topics: ['measurements'],
          window: { ...next, timeZone: 'UTC' },
        });
      return {
        ok: true,
        value: {
          text: JSON.stringify({
            type: 'result',
            value: { indexes: [ordinal] },
          }),
          toolCalls: [],
          finishReason: 'complete',
        },
      };
    });
    const { auth, live } = dailyReportAtomicSaveConsent(false, true);
    const service = createDailyReportService({
      database,
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => 'daily-overlap-scope',
      resolveSelected: async () => selectedReportProvider(provider, true),
      consent: { authorize: auth, ...live },
    });
    const result = await service(reportRequest());
    if (result.status !== 'completed') throw new Error(JSON.stringify(result));
    expect(wires).toHaveLength(4);
    const receipt = (wire: LanguageModelRequest, id: string) => {
      const message = wire.messages.find(
        m => m.role === 'tool' && m.toolCallId === id,
      );
      if (message?.role !== 'tool') throw new Error('Missing checked receipt.');
      return message.result as {
        evidenceIds: string[];
        coverage: {
          gaps: string[];
          requestedTimeRange: unknown;
          coveredTimeRange?: unknown;
        }[];
      };
    };
    const narrow = receipt(wires[1]!, 'scope-1');
    expect(narrow.evidenceIds).toHaveLength(1);
    expect(narrow.coverage[0]).toMatchObject({
      requestedTimeRange: windows[0],
      gaps: ['returned_daily_fact_extends_beyond_requested_window'],
    });
    expect(narrow.coverage[0]).not.toHaveProperty('coveredTimeRange');
    const empty = receipt(wires[2]!, 'scope-2');
    expect(empty.evidenceIds).toEqual([]);
    expect(empty.coverage[0]).toMatchObject({
      requestedTimeRange: windows[1],
      gaps: ['no_matching_records_in_daily_report_window'],
    });
    expect(empty.coverage[0]).not.toHaveProperty('coveredTimeRange');
    const clipped = receipt(wires[3]!, 'scope-3');
    expect(clipped.evidenceIds).toEqual(narrow.evidenceIds);
    expect(clipped.coverage[0]).toMatchObject({
      requestedTimeRange: windows[2],
      coveredTimeRange: {
        fromInclusive: windows[2]!.fromInclusive,
        toExclusive: '2035-01-01T12:00:00Z',
      },
      gaps: ['daily_window_after_record_cutoff'],
    });
    expect(
      result.report.observations.some(
        row =>
          row.text.includes('조회한 기록 3개') &&
          row.text.includes('2035년 1월 1일 01:00') &&
          row.text.includes('2035년 1월 1일 03:00'),
      ),
    ).toBe(true);
    const refs = result.report.observations
      .flatMap(row => row.sourceReferences)
      .map(ref => ref.recordId);
    expect([...refs].sort()).toEqual(expected.sort());
    connection.reopen();
    expect(
      await createDailyReportStorage(connection.database).lookup(
        createDailyReportIdentity('2035-01-01', 'UTC'),
      ),
    ).toMatchObject({ status: 'saved', report: result.report });
  });
});
