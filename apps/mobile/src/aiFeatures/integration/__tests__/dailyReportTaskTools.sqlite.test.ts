import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { dailyReportTaskToolsFixture } from '../testSupport/dailyReportTaskToolsFixture';

test.each(['current', 'revoked'] as const)(
  'shared Daily graph checks same-day reads and exact remote grant (%s)',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      const { provider, tools, graph, request, auth, switchSelection, run } =
        await dailyReportTaskToolsFixture(connection.database);
      expect(tools.map(tool => tool.id)).toEqual([
        appDataReads.health,
        appDataReads.personal,
      ]);
      const requests: LanguageModelRequest[] = [];
      const calls: LanguageModelResponse['toolCalls'] = [
        {
          id: 'outside',
          name: appDataReads.health,
          arguments: { days: 2, topics: ['measurements'] },
        },
        {
          id: 'today',
          name: appDataReads.health,
          arguments: { topics: ['measurements'], detail: 'summary' },
        },
        {
          id: 'symptom',
          name: appDataReads.personal,
          arguments: { query: 'symptom' },
        },
      ];
      const generate = jest
        .spyOn(provider, 'generate')
        .mockImplementation(async wire => {
          requests.push(wire);
          const call = calls[requests.length - 1];
          return {
            ok: true,
            value: call
              ? { text: '', toolCalls: [call], finishReason: 'tool_calls' }
              : {
                  text: JSON.stringify({
                    type: 'result',
                    value: { indexes: [0, 1] },
                  }),
                  toolCalls: [],
                  finishReason: 'complete',
                },
          };
        });
      let enter!: (signal: AbortSignal) => void;
      let release!: () => void;
      const entered = new Promise<AbortSignal>(resolve => {
        enter = resolve;
      });
      const released = new Promise<void>(resolve => {
        release = resolve;
      });
      const originalSearch = tools[0]!.search.bind(tools[0]!);
      const held = jest.fn(
        async (searchRequest: Parameters<typeof originalSearch>[0]) => {
          enter(searchRequest.signal);
          if (mode === 'revoked') await released;
          return originalSearch(searchRequest);
        },
      );
      const pending = run([{ ...tools[0]!, search: held }, ...tools.slice(1)]);
      if (mode === 'revoked') {
        const readSignal = await Promise.race([
          entered,
          pending.then(() => {
            throw new Error('Read did not start');
          }),
        ]);
        switchSelection();
        const denied = await pending;
        expect(denied?.status).toBe('consent_required');
        expect(readSignal.aborted).toBe(true);
        expect(request.signal.aborted).toBe(false);
        expect(held).toHaveBeenCalledTimes(1);
        expect(generate).toHaveBeenCalledTimes(1);
        expect(auth).toHaveBeenCalledTimes(1);
        release();
        return;
      }
      release();
      const outcome = await pending;
      expect(outcome?.status).toBe('result');
      expect(generate).toHaveBeenCalledTimes(4);
      expect(auth).toHaveBeenCalledTimes(4);
      expect(JSON.stringify(requests[1])).toContain(
        'requested_window_outside_daily_report_window',
      );
      const reply = (wire: LanguageModelRequest, id: string) => {
        const message = wire.messages.find(
          m => m.role === 'tool' && m.toolCallId === id,
        );
        if (message?.role !== 'tool')
          throw new Error('Missing actual tool reply: ' + id);
        return message.result as {
          evidenceIds: string[];
          coverage: { gaps: string[]; returnedCount: number }[];
        };
      };
      expect(reply(requests[1]!, 'outside')).toMatchObject({
        evidenceIds: [],
        coverage: [
          {
            gaps: ['requested_window_outside_daily_report_window'],
            returnedCount: 0,
          },
        ],
        // The same refusal an on-device model reads (dailyDocumentOwner).
        readMetadata: {
          items: [],
          status: 'out_of_window',
          reason: 'requested_window_outside_daily_report_window',
          authorizedWindow: { localDate: '2035-01-01', timeZone: 'UTC' },
        },
      });
      for (const [wire, id, kind] of [
        [requests[2]!, 'today', 'health_observation'],
        [requests[3]!, 'symptom', 'symptom_entry'],
      ] as const) {
        const read = reply(wire, id);
        expect(read.evidenceIds).toHaveLength(1);
        expect(read.coverage[0]).toMatchObject({ gaps: [], returnedCount: 1 });
        expect(
          graph.evidence.sourcesByAlias
            .get(read.evidenceIds[0]!)
            ?.map(row => row.source),
        ).toEqual([kind]);
      }
      if (outcome?.status !== 'result') throw new Error('Missing result');
      const sourceRecords = outcome.citations.flatMap(
        reference =>
          graph.evidence.sourcesByAlias.get(reference.evidenceId) ?? [],
      );
      expect(new Set(sourceRecords.map(record => record.source))).toEqual(
        new Set(['health_observation', 'symptom_entry']),
      );
    } finally {
      connection.close();
    }
  },
);
