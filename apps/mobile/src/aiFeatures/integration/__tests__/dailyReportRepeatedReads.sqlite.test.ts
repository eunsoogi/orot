import { providerSuccess, type JsonObject } from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  DAILY_NO_MATCH_REASON,
  DAILY_OUT_OF_WINDOW_REASON,
} from '../dailyReportReadPolicy';
import { dailyReportTaskToolsFixture } from '../testSupport/dailyReportTaskToolsFixture';

const instant = (time: number) => new Date(time).toISOString();
const day = (daysBefore: number) =>
  Date.UTC(2035, 0, 1) - daysBefore * 86_400_000;
const health = (from: number, to: number, topic: string): JsonObject => ({
  window: {
    fromInclusive: instant(from),
    toExclusive: instant(to),
    timeZone: 'UTC',
  },
  topics: [topic],
});

test.each<
  [string, string, (read: number) => JsonObject, number, string | null]
>([
  [
    'the same day outside the report',
    appDataReads.health,
    () => health(day(2), day(1), 'measurements'),
    2,
    DAILY_OUT_OF_WINDOW_REASON,
  ],
  [
    'another day outside the report each time',
    appDataReads.health,
    read => health(day(read + 1), day(read), 'measurements'),
    4,
    DAILY_OUT_OF_WINDOW_REASON,
  ],
  [
    'a longer refused period each time',
    appDataReads.health,
    read => ({ days: read + 1, topics: ['measurements'] }),
    4,
    DAILY_OUT_OF_WINDOW_REASON,
  ],
  [
    'another empty minute of the day each time',
    appDataReads.health,
    read =>
      health(
        day(0) + read * 60_000,
        day(0) + read * 60_000 + 30_000,
        'medications',
      ),
    4,
    DAILY_NO_MATCH_REASON,
  ],
  [
    'other words that return the same scoped symptom each time',
    appDataReads.personal,
    read => ({ query: `unmatched ${read}` }),
    4,
    null,
  ],
])(
  'Daily Summary retains distinct reads and settles the exhausted scope: %s',
  async (_name, name, input, readerCalls, expectedReason) => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      const f = await dailyReportTaskToolsFixture(connection.database);
      const tool = f.tools.find(candidate => candidate.id === name);
      if (!tool) throw new Error('Missing scoped Daily reader');
      const search = jest.spyOn(tool, 'search');
      let calls = 0;
      jest.spyOn(f.provider, 'generate').mockImplementation(async request => {
        calls++;
        if (calls <= readerCalls + 1) {
          expect(
            request.tools?.some(candidate => candidate.name === name),
          ).toBe(true);
          return providerSuccess({
            text: '',
            toolCalls: [
              {
                id: `read-${calls}`,
                name,
                arguments: input(Math.min(calls, readerCalls)),
              },
            ],
            finishReason: 'tool_calls',
          });
        }
        expect(request.tools ?? []).toEqual([]);
        expect(request.messages).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              role: 'tool',
              result: expect.objectContaining({
                status: 'unchanged',
                reused: true,
              }),
            }),
          ]),
        );
        return providerSuccess({
          text: JSON.stringify({ type: 'result', value: { indexes: [0] } }),
          toolCalls: [],
          finishReason: 'complete',
        });
      });
      expect((await f.run())?.status).toBe('result');
      // None of the distinct requests is inferred exhausted; the final identical
      // request is settled from the checked receipt instead of rerunning the reader.
      expect(search).toHaveBeenCalledTimes(readerCalls);
      const observations = await Promise.all(
        search.mock.results.map(result => result.value),
      );
      for (const observation of observations) {
        if (expectedReason)
          expect(observation).toMatchObject({
            items: [],
            coverage: [
              expect.objectContaining({
                gaps: expect.arrayContaining([expectedReason]),
              }),
            ],
          });
        else {
          // This fixture's personal read actually returns the same authorized
          // symptom despite different wording; it is not an empty search.
          expect(observation).toMatchObject({
            items: [
              expect.objectContaining({
                sourceKind: 'personal_record',
                effectiveTime: '2035-01-01T04:00:00Z',
              }),
            ],
            coverage: [expect.objectContaining({ returnedCount: 1, gaps: [] })],
          });
          expect(observation).toEqual(observations[0]);
        }
      }
      expect(calls).toBe(readerCalls + 2);
      // Every external model request still obtains its own exact consent.
      expect(f.auth).toHaveBeenCalledTimes(calls);
    } finally {
      connection.close();
    }
  },
);
